//! Vault backend: every folder in the app is a real folder on disk, every item a real file.
//! Paths crossing the bridge are vault-relative and use '/' separators.

#[cfg(desktop)]
mod hotkey;
mod locks;
mod order;
mod updater;

use locks::Locks;
use order::Order;

use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Manager, State};
use tauri_plugin_opener::OpenerExt;

type Res<T> = Result<T, String>;

fn e<E: std::fmt::Display>(err: E) -> String {
    err.to_string()
}

/// Hidden app folder inside the vault (trash now, search index later).
const SYSTEM_DIR: &str = ".vault";
const MESSAGE_SUFFIX: &str = ".message.md";
const RICH_NOTE_SUFFIX: &str = ".note.html";
const BOARD_SUFFIX: &str = ".excalidraw";
/// Two-part extensions that must stay together when splitting a file name.
const COMPOUND_SUFFIXES: [&str; 2] = [MESSAGE_SUFFIX, RICH_NOTE_SUFFIX];
const PREVIEW_CHARS: usize = 280;
const MAX_TEXT_SCAN: u64 = 2 * 1024 * 1024;

#[derive(Default)]
struct AppState {
    vault: Mutex<Option<PathBuf>>,
    locks: Mutex<Locks>,
    order: Mutex<Order>,
}

#[derive(Serialize, Deserialize, Default)]
struct Config {
    vault_path: Option<String>,
    /// Keys that bring Vault to the front. Missing = default, empty = turned off.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    hotkey: Option<String>,
}

// ---------- config ----------

fn config_file(app: &AppHandle) -> Res<PathBuf> {
    let dir = app.path().app_config_dir().map_err(e)?;
    fs::create_dir_all(&dir).map_err(e)?;
    Ok(dir.join("config.json"))
}

fn load_config(app: &AppHandle) -> Config {
    config_file(app)
        .ok()
        .and_then(|p| fs::read_to_string(p).ok())
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

fn save_config(app: &AppHandle, cfg: &Config) -> Res<()> {
    fs::write(config_file(app)?, serde_json::to_string_pretty(cfg).map_err(e)?).map_err(e)
}

fn activate_vault(app: &AppHandle, state: &AppState, path: PathBuf) -> Res<()> {
    fs::create_dir_all(path.join(SYSTEM_DIR).join("trash")).map_err(e)?;
    app.asset_protocol_scope()
        .allow_directory(&path, true)
        .map_err(e)?;
    *state.locks.lock().unwrap() = Locks::load(&path, SYSTEM_DIR);
    *state.order.lock().unwrap() = Order::load(&path, SYSTEM_DIR);
    *state.vault.lock().unwrap() = Some(path);
    Ok(())
}

/// Marks items as locked (directly, or by being inside a locked folder).
fn annotate_locks(items: &mut [Item], locks: &Locks) {
    for it in items {
        it.locked = locks.is_locked(&it.path);
        it.lock_inherited = !it.locked && locks.locked_ancestor(&it.path).is_some();
    }
}

/// After a rename/move, carry the custom folder order over to the new path.
fn follow_order(state: &State<AppState>, root: &Path, old: &str, new: &str) -> Res<()> {
    let mut order = state.order.lock().unwrap();
    let (old_parent, old_name) = old.rsplit_once('/').unwrap_or(("", old));
    let (new_parent, new_name) = new.rsplit_once('/').unwrap_or(("", new));
    let mut changed = false;
    if old_parent == new_parent {
        changed |= order.rename_child(old_parent, old_name, new_name);
    }
    changed |= order.remap(old, new);
    if changed {
        order.save(root, SYSTEM_DIR)?;
    }
    Ok(())
}

/// After a rename/move, carry locks over to the new path.
fn follow_locks(state: &State<AppState>, root: &Path, old: &str, new: &str) -> Res<()> {
    let mut locks = state.locks.lock().unwrap();
    if locks.remap(old, new) {
        locks.save(root, SYSTEM_DIR)?;
    }
    Ok(())
}

// ---------- path helpers ----------

fn vault(state: &State<AppState>) -> Res<PathBuf> {
    state
        .vault
        .lock()
        .unwrap()
        .clone()
        .ok_or_else(|| "No vault selected".to_string())
}

/// Join a vault-relative path, refusing anything that could escape the vault.
fn resolve(root: &Path, rel: &str) -> Res<PathBuf> {
    let mut p = root.to_path_buf();
    for c in Path::new(rel).components() {
        match c {
            Component::Normal(s) => p.push(s),
            Component::CurDir => {}
            _ => return Err(format!("Invalid path: {rel}")),
        }
    }
    Ok(p)
}

fn to_rel(root: &Path, abs: &Path) -> String {
    abs.strip_prefix(root)
        .map(|p| p.to_string_lossy().replace('\\', "/"))
        .unwrap_or_default()
}

fn is_hidden(name: &str) -> bool {
    name.starts_with('.')
}

fn sanitize(name: &str) -> String {
    let cleaned: String = name
        .chars()
        .map(|c| match c {
            '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*' => ' ',
            c if c.is_control() => ' ',
            c => c,
        })
        .collect();
    let cleaned = cleaned.split_whitespace().collect::<Vec<_>>().join(" ");
    let cleaned = cleaned.trim_end_matches(['.', ' ']).to_string();
    let cleaned: String = cleaned.chars().take(120).collect();
    if cleaned.is_empty() {
        "Untitled".into()
    } else {
        cleaned
    }
}

fn unique_path(dir: &Path, stem: &str, suffix: &str) -> PathBuf {
    let mut p = dir.join(format!("{stem}{suffix}"));
    let mut i = 2;
    while p.exists() {
        p = dir.join(format!("{stem} ({i}){suffix}"));
        i += 1;
    }
    p
}

fn now_ms() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0)
}

/// Split a file name into (title, suffix). "chat.message.md" -> ("chat", ".message.md").
fn split_name(name: &str, is_dir: bool) -> (String, String) {
    if is_dir {
        return (name.to_string(), String::new());
    }
    let lower = name.to_lowercase();
    for suffix in COMPOUND_SUFFIXES {
        if lower.ends_with(suffix) && name.len() > suffix.len() {
            let n = name.len() - suffix.len();
            return (name[..n].to_string(), name[n..].to_string());
        }
    }
    match name.rfind('.') {
        Some(i) if i > 0 => (name[..i].to_string(), name[i..].to_string()),
        _ => (name.to_string(), String::new()),
    }
}

fn kind_of(suffix: &str, is_dir: bool) -> &'static str {
    if is_dir {
        return "folder";
    }
    match suffix.to_lowercase().as_str() {
        MESSAGE_SUFFIX => "message",
        RICH_NOTE_SUFFIX | ".md" | ".txt" => "note",
        BOARD_SUFFIX => "board",
        ".url" => "link",
        ".jpg" | ".jpeg" | ".png" | ".gif" | ".webp" | ".bmp" | ".svg" | ".avif" | ".ico" => {
            "photo"
        }
        ".mp4" | ".webm" | ".mov" | ".mkv" | ".avi" | ".m4v" => "video",
        ".mp3" | ".wav" | ".m4a" | ".ogg" | ".flac" | ".aac" => "audio",
        _ => "doc",
    }
}

// ---------- item model ----------

#[derive(Serialize, Clone)]
struct Item {
    name: String,
    title: String,
    suffix: String,
    path: String,
    kind: String,
    size: u64,
    modified: u64,
    preview: Option<String>,
    url: Option<String>,
    subtitle: Option<String>,
    locked: bool,
    lock_inherited: bool,
}

fn read_small(path: &Path, size: u64) -> Option<String> {
    if size > MAX_TEXT_SCAN {
        return None;
    }
    fs::read_to_string(path).ok()
}

fn parse_url_file(text: &str) -> Option<String> {
    text.lines()
        .find_map(|l| l.trim().strip_prefix("URL=").map(|u| u.trim().to_string()))
}

/// Returns (front-matter fields, body) for a message file.
fn parse_message(text: &str) -> (Vec<(String, String)>, String) {
    let t = text.trim_start_matches('\u{feff}');
    if let Some(rest) = t.strip_prefix("---") {
        if let Some(end) = rest.find("\n---") {
            let fields = rest[..end]
                .lines()
                .filter_map(|l| {
                    let (k, v) = l.split_once(':')?;
                    Some((k.trim().to_string(), v.trim().to_string()))
                })
                .collect();
            let body = rest[end + 4..].trim_start_matches(['\r', '\n']).to_string();
            return (fields, body);
        }
    }
    (vec![], t.to_string())
}

/// Plain text of a rich note: tags dropped (embedded images included), blocks become new lines.
fn html_to_text(html: &str) -> String {
    const BLOCKS: [&str; 14] = [
        "p", "/p", "br", "br/", "/h1", "/h2", "/h3", "/h4", "/li", "/blockquote", "/pre", "/tr", "/summary", "hr",
    ];
    let mut out = String::with_capacity(html.len() / 2);
    let mut chars = html.chars();
    while let Some(c) = chars.next() {
        if c == '<' {
            let mut tag = String::new();
            for t in chars.by_ref() {
                if t == '>' {
                    break;
                }
                tag.push(t);
            }
            let name: String = tag
                .trim()
                .split(|ch: char| ch.is_whitespace())
                .next()
                .unwrap_or("")
                .to_lowercase();
            if BLOCKS.contains(&name.as_str()) && !out.ends_with('\n') && !out.is_empty() {
                out.push('\n');
            } else if name.starts_with("/td") || name.starts_with("/th") {
                out.push(' ');
            }
        } else {
            out.push(c);
        }
    }
    out.replace("&nbsp;", " ")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&amp;", "&")
        .trim()
        .to_string()
}

fn clip(s: &str) -> String {
    let s = s.trim();
    if s.chars().count() > PREVIEW_CHARS {
        format!("{}…", s.chars().take(PREVIEW_CHARS).collect::<String>())
    } else {
        s.to_string()
    }
}

/// Builds an item; also returns the searchable text body when it is a text kind.
fn make_item(root: &Path, abs: &Path) -> Option<(Item, Option<String>)> {
    let meta = fs::metadata(abs).ok()?;
    let name = abs.file_name()?.to_string_lossy().to_string();
    let is_dir = meta.is_dir();
    let (title, suffix) = split_name(&name, is_dir);
    let kind = kind_of(&suffix, is_dir);
    let modified = meta
        .modified()
        .ok()
        .and_then(|m| m.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);

    let mut item = Item {
        name,
        title,
        suffix,
        path: to_rel(root, abs),
        kind: kind.into(),
        size: if is_dir { 0 } else { meta.len() },
        modified,
        preview: None,
        url: None,
        subtitle: None,
        locked: false,
        lock_inherited: false,
    };

    let mut text = None;
    match kind {
        "note" => {
            let raw = read_small(abs, meta.len());
            text = if item.suffix.eq_ignore_ascii_case(RICH_NOTE_SUFFIX) {
                raw.as_deref().map(html_to_text)
            } else {
                raw
            };
            item.preview = text.as_deref().map(clip);
        }
        "board" => {
            // Boards can hold big embedded images, so allow a larger read for the thumbnail.
            if let Some(json) = (meta.len() < 50 * 1024 * 1024)
                .then(|| fs::read_to_string(abs).ok())
                .flatten()
                .and_then(|s| serde_json::from_str::<serde_json::Value>(&s).ok())
            {
                item.preview = json["vaultThumbnail"].as_str().map(String::from);
                let words: Vec<&str> = json["elements"]
                    .as_array()
                    .map(|els| {
                        els.iter()
                            .filter(|el| !el["isDeleted"].as_bool().unwrap_or(false))
                            .filter_map(|el| el["text"].as_str())
                            .collect()
                    })
                    .unwrap_or_default();
                let count = json["elements"].as_array().map(|a| a.len()).unwrap_or(0);
                item.subtitle = Some(format!("{count} element{}", if count == 1 { "" } else { "s" }));
                text = Some(words.join("\n"));
            }
        }
        "message" => {
            if let Some(raw) = read_small(abs, meta.len()) {
                let (fields, body) = parse_message(&raw);
                let get = |k: &str| {
                    fields
                        .iter()
                        .find(|(f, _)| f == k)
                        .map(|(_, v)| v.clone())
                        .filter(|v| !v.is_empty())
                };
                let sub: Vec<String> = [get("sender"), get("source")].into_iter().flatten().collect();
                if !sub.is_empty() {
                    item.subtitle = Some(sub.join(" · "));
                }
                item.preview = Some(clip(&body));
                text = Some(raw);
            }
        }
        "link" => {
            if let Some(raw) = read_small(abs, meta.len()) {
                item.url = parse_url_file(&raw);
                text = item.url.clone();
            }
        }
        "folder" => {
            let count = fs::read_dir(abs)
                .map(|rd| {
                    rd.flatten()
                        .filter(|d| !is_hidden(&d.file_name().to_string_lossy()))
                        .count()
                })
                .unwrap_or(0);
            item.subtitle = Some(format!("{count} item{}", if count == 1 { "" } else { "s" }));
        }
        _ => {}
    }
    Some((item, text))
}

fn sort_items(items: &mut [Item], order: &Order, parent: &str) {
    items.sort_by(|a, b| {
        (a.kind != "folder")
            .cmp(&(b.kind != "folder"))
            .then_with(|| {
                if a.kind == "folder" {
                    order.key(parent, &a.name).cmp(&order.key(parent, &b.name))
                } else {
                    b.modified.cmp(&a.modified)
                }
            })
    });
}

// ---------- vault commands ----------

#[tauri::command]
fn get_vault(state: State<AppState>) -> Option<String> {
    state
        .vault
        .lock()
        .unwrap()
        .as_ref()
        .map(|p| p.to_string_lossy().to_string())
}

#[tauri::command]
fn default_vault_path(app: AppHandle) -> Res<String> {
    Ok(app
        .path()
        .home_dir()
        .map_err(e)?
        .join("Vault")
        .to_string_lossy()
        .to_string())
}

#[tauri::command]
fn set_vault(app: AppHandle, state: State<AppState>, path: String) -> Res<String> {
    let p = PathBuf::from(path.trim());
    if !p.is_absolute() {
        return Err("Please choose a full folder path".into());
    }
    let fresh = !p.exists();
    fs::create_dir_all(&p).map_err(e)?;
    if fresh {
        fs::create_dir_all(p.join("Inbox")).map_err(e)?;
    }
    activate_vault(&app, &state, p.clone())?;
    save_config(
        &app,
        &Config {
            vault_path: Some(p.to_string_lossy().to_string()),
            ..load_config(&app)
        },
    )?;
    Ok(p.to_string_lossy().to_string())
}

#[derive(Serialize)]
struct FolderNode {
    name: String,
    path: String,
    locked: bool,
    children: Vec<FolderNode>,
}

fn folder_tree(root: &Path, dir: &Path, locks: &Locks, order: &Order) -> Vec<FolderNode> {
    let parent = to_rel(root, dir);
    let mut out: Vec<FolderNode> = fs::read_dir(dir)
        .map(|rd| {
            rd.flatten()
                .filter(|d| d.file_type().map(|t| t.is_dir()).unwrap_or(false))
                .filter(|d| !is_hidden(&d.file_name().to_string_lossy()))
                .map(|d| {
                    let p = d.path();
                    let path = to_rel(root, &p);
                    FolderNode {
                        name: d.file_name().to_string_lossy().to_string(),
                        locked: locks.is_locked(&path),
                        path,
                        children: folder_tree(root, &p, locks, order),
                    }
                })
                .collect()
        })
        .unwrap_or_default();
    out.sort_by_key(|f| order.key(&parent, &f.name));
    out
}

#[tauri::command]
fn list_folders(state: State<AppState>) -> Res<Vec<FolderNode>> {
    let root = vault(&state)?;
    let locks = state.locks.lock().unwrap();
    let order = state.order.lock().unwrap();
    Ok(folder_tree(&root, &root, &locks, &order))
}

#[tauri::command]
fn list_items(state: State<AppState>, folder: String) -> Res<Vec<Item>> {
    let root = vault(&state)?;
    let dir = resolve(&root, &folder)?;
    let mut items: Vec<Item> = fs::read_dir(&dir)
        .map_err(e)?
        .flatten()
        .filter(|d| !is_hidden(&d.file_name().to_string_lossy()))
        .filter_map(|d| make_item(&root, &d.path()).map(|(i, _)| i))
        .collect();
    sort_items(&mut items, &state.order.lock().unwrap(), &folder);
    annotate_locks(&mut items, &state.locks.lock().unwrap());
    Ok(items)
}

#[tauri::command]
fn get_item(state: State<AppState>, path: String) -> Res<Item> {
    let root = vault(&state)?;
    let mut item = make_item(&root, &resolve(&root, &path)?)
        .map(|(i, _)| i)
        .ok_or_else(|| "Item not found".to_string())?;
    annotate_locks(std::slice::from_mut(&mut item), &state.locks.lock().unwrap());
    Ok(item)
}

/// Saves the custom order of the folders directly inside `parent` (names, top to bottom).
#[tauri::command]
fn set_folder_order(state: State<AppState>, parent: String, names: Vec<String>) -> Res<()> {
    let root = vault(&state)?;
    let dir = resolve(&root, &parent)?;
    let names: Vec<String> = names.into_iter().filter(|n| dir.join(n).is_dir()).collect();
    let mut order = state.order.lock().unwrap();
    order.set(&parent, names);
    order.save(&root, SYSTEM_DIR)
}

#[tauri::command]
fn set_lock(state: State<AppState>, path: String, locked: bool) -> Res<()> {
    let root = vault(&state)?;
    if path.is_empty() {
        return Err("The vault itself can't be locked; lock its folders instead".into());
    }
    if !resolve(&root, &path)?.exists() {
        return Err("Item not found".into());
    }
    let mut locks = state.locks.lock().unwrap();
    locks.set_locked(&path, locked);
    locks.save(&root, SYSTEM_DIR)
}

#[tauri::command]
fn create_folder(state: State<AppState>, parent: String, name: String) -> Res<String> {
    let root = vault(&state)?;
    let dir = resolve(&root, &parent)?;
    let p = unique_path(&dir, &sanitize(&name), "");
    fs::create_dir_all(&p).map_err(e)?;
    Ok(to_rel(&root, &p))
}

#[tauri::command]
fn rename_entry(state: State<AppState>, path: String, new_title: String) -> Res<String> {
    let root = vault(&state)?;
    let src = resolve(&root, &path)?;
    if path.is_empty() {
        return Err("Cannot rename the vault itself".into());
    }
    let name = src.file_name().ok_or("Bad path")?.to_string_lossy().to_string();
    let (old_title, suffix) = split_name(&name, src.is_dir());
    let title = sanitize(&new_title);
    if title == old_title {
        return Ok(path);
    }
    let dest = unique_path(src.parent().ok_or("Bad path")?, &title, &suffix);
    fs::rename(&src, &dest).map_err(e)?;
    let new_path = to_rel(&root, &dest);
    follow_locks(&state, &root, &path, &new_path)?;
    follow_order(&state, &root, &path, &new_path)?;
    Ok(new_path)
}

#[tauri::command]
fn delete_entry(state: State<AppState>, path: String) -> Res<()> {
    let root = vault(&state)?;
    if path.is_empty() {
        return Err("Cannot delete the vault itself".into());
    }
    let src = resolve(&root, &path)?;
    if let Some(why) = state.locks.lock().unwrap().delete_blocker(&path) {
        return Err(format!("Can't delete: {why}. Unlock it first."));
    }
    let name = src.file_name().ok_or("Bad path")?.to_string_lossy().to_string();
    let trash = root.join(SYSTEM_DIR).join("trash");
    fs::create_dir_all(&trash).map_err(e)?;
    fs::rename(&src, trash.join(format!("{}-{}", now_ms(), name))).map_err(e)
}

#[tauri::command]
fn move_entry(state: State<AppState>, path: String, dest_folder: String) -> Res<String> {
    let root = vault(&state)?;
    let src = resolve(&root, &path)?;
    let dest_dir = resolve(&root, &dest_folder)?;
    if dest_dir.starts_with(&src) {
        return Err("Cannot move a folder into itself".into());
    }
    if src.parent() == Some(dest_dir.as_path()) {
        return Ok(path);
    }
    let name = src.file_name().ok_or("Bad path")?.to_string_lossy().to_string();
    let (title, suffix) = split_name(&name, src.is_dir());
    let dest = unique_path(&dest_dir, &title, &suffix);
    fs::rename(&src, &dest).map_err(e)?;
    let new_path = to_rel(&root, &dest);
    follow_locks(&state, &root, &path, &new_path)?;
    follow_order(&state, &root, &path, &new_path)?;
    Ok(new_path)
}

// ---------- content commands ----------

#[tauri::command]
fn create_note(state: State<AppState>, folder: String, title: String) -> Res<String> {
    let root = vault(&state)?;
    let p = unique_path(&resolve(&root, &folder)?, &sanitize(&title), RICH_NOTE_SUFFIX);
    fs::write(&p, "").map_err(e)?;
    Ok(to_rel(&root, &p))
}

#[tauri::command]
fn create_board(state: State<AppState>, folder: String, title: String) -> Res<String> {
    let root = vault(&state)?;
    let p = unique_path(&resolve(&root, &folder)?, &sanitize(&title), BOARD_SUFFIX);
    let empty = serde_json::json!({
        "type": "excalidraw",
        "version": 2,
        "source": "vault",
        "elements": [],
        "appState": {},
        "files": {}
    });
    fs::write(&p, serde_json::to_string(&empty).map_err(e)?).map_err(e)?;
    Ok(to_rel(&root, &p))
}

#[tauri::command]
fn read_text(state: State<AppState>, path: String) -> Res<String> {
    let root = vault(&state)?;
    fs::read_to_string(resolve(&root, &path)?).map_err(e)
}

#[tauri::command]
fn write_text(state: State<AppState>, path: String, content: String) -> Res<()> {
    let root = vault(&state)?;
    fs::write(resolve(&root, &path)?, content).map_err(e)
}

fn url_file_body(url: &str) -> String {
    format!("[InternetShortcut]\r\nURL={}\r\n", url.trim())
}

fn title_from_url(url: &str) -> String {
    let rest = url.split("://").nth(1).unwrap_or(url);
    rest.split(['/', '?', '#']).next().unwrap_or(rest).trim_start_matches("www.").to_string()
}

#[tauri::command]
fn save_link(state: State<AppState>, folder: String, url: String, title: String) -> Res<String> {
    let root = vault(&state)?;
    let mut url = url.trim().to_string();
    if url.is_empty() {
        return Err("URL is empty".into());
    }
    if !url.contains("://") {
        url = format!("https://{url}");
    }
    let title = if title.trim().is_empty() { title_from_url(&url) } else { title };
    let p = unique_path(&resolve(&root, &folder)?, &sanitize(&title), ".url");
    fs::write(&p, url_file_body(&url)).map_err(e)?;
    Ok(to_rel(&root, &p))
}

#[tauri::command]
fn update_link(state: State<AppState>, path: String, url: String) -> Res<()> {
    let root = vault(&state)?;
    fs::write(resolve(&root, &path)?, url_file_body(&url)).map_err(e)
}

fn one_line(s: &str) -> String {
    s.replace(['\r', '\n'], " ").trim().to_string()
}

#[tauri::command]
fn save_message(
    state: State<AppState>,
    folder: String,
    title: String,
    sender: String,
    source: String,
    date: String,
    text: String,
) -> Res<String> {
    let root = vault(&state)?;
    let title = if title.trim().is_empty() {
        let first: String = text.split_whitespace().take(6).collect::<Vec<_>>().join(" ");
        if first.is_empty() { "Message".to_string() } else { first }
    } else {
        title
    };
    let body = format!(
        "---\ntype: message\nsender: {}\nsource: {}\ndate: {}\n---\n{}\n",
        one_line(&sender),
        one_line(&source),
        one_line(&date),
        text.trim_end()
    );
    let p = unique_path(&resolve(&root, &folder)?, &sanitize(&title), MESSAGE_SUFFIX);
    fs::write(&p, body).map_err(e)?;
    Ok(to_rel(&root, &p))
}

fn copy_recursive(src: &Path, dest: &Path) -> std::io::Result<usize> {
    if src.is_dir() {
        fs::create_dir_all(dest)?;
        let mut n = 0;
        for entry in fs::read_dir(src)?.flatten() {
            n += copy_recursive(&entry.path(), &dest.join(entry.file_name()))?;
        }
        Ok(n)
    } else {
        fs::copy(src, dest)?;
        Ok(1)
    }
}

#[derive(Serialize)]
struct ImportResult {
    imported: usize,
    errors: Vec<String>,
}

/// Copies files and whole folders (with everything inside) into the vault.
/// Runs on a worker thread so big copies never freeze the window.
#[tauri::command]
async fn import_files(state: State<'_, AppState>, folder: String, paths: Vec<String>) -> Res<ImportResult> {
    let root = vault(&state)?;
    tauri::async_runtime::spawn_blocking(move || import_blocking(root, folder, paths))
        .await
        .map_err(e)?
}

fn import_blocking(root: PathBuf, folder: String, paths: Vec<String>) -> Res<ImportResult> {
    let dir = resolve(&root, &folder)?;
    let mut result = ImportResult { imported: 0, errors: vec![] };
    for raw in paths {
        let src = PathBuf::from(&raw);
        let Some(name) = src.file_name().map(|n| n.to_string_lossy().to_string()) else {
            continue;
        };
        if src.starts_with(&root) && src.parent() == Some(dir.as_path()) {
            continue; // already here
        }
        let (title, suffix) = split_name(&name, src.is_dir());
        let dest = unique_path(&dir, &title, &suffix);
        if src.is_dir() && dest.starts_with(&src) {
            result.errors.push(format!("{name}: cannot copy a folder into itself"));
            continue;
        }
        match copy_recursive(&src, &dest) {
            Ok(n) => result.imported += n,
            Err(err) => result.errors.push(format!("{name}: {err}")),
        }
    }
    Ok(result)
}

/// Decodes the %XX escapes that `encodeURIComponent` produces (IPC headers must be ASCII).
fn percent_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() {
            let hex = |c: u8| (c as char).to_digit(16);
            if let (Some(h), Some(l)) = (hex(b[i + 1]), hex(b[i + 2])) {
                out.push((h * 16 + l) as u8);
                i += 3;
                continue;
            }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).to_string()
}

/// Saves file bytes sent from the web view (phone gallery/camera/file picker, which give no file paths).
/// Big files arrive in pieces: the first call creates the file and returns its path; later calls send
/// `x-append-to` with that path to add the next piece.
#[tauri::command]
fn import_bytes(state: State<AppState>, request: tauri::ipc::Request) -> Res<String> {
    let root = vault(&state)?;
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("Expected file contents".into());
    };
    let header = |k: &str| {
        request
            .headers()
            .get(k)
            .and_then(|v| v.to_str().ok())
            .map(percent_decode)
    };
    if let Some(existing) = header("x-append-to") {
        use std::io::Write;
        let p = resolve(&root, &existing)?;
        let mut f = fs::OpenOptions::new().append(true).open(&p).map_err(e)?;
        f.write_all(bytes).map_err(e)?;
        return Ok(existing);
    }
    let name = header("x-name").unwrap_or_else(|| "file".into());
    let (title, suffix) = split_name(&name, false);
    // Files put inside a note live in the hidden attachments area, not in the folder view.
    let dir = if header("x-attach").is_some() {
        new_attachment_dir(&root)?
    } else {
        resolve(&root, &header("x-folder").unwrap_or_default())?
    };
    let p = unique_path(&dir, &sanitize(&title), &suffix.to_lowercase());
    fs::write(&p, bytes).map_err(e)?;
    Ok(to_rel(&root, &p))
}

// ---------- note attachments ----------

/// A fresh `.vault/attachments/<time>` folder. Attachments are addressed by vault path, so they
/// keep working when the note that shows them is renamed or moved.
fn new_attachment_dir(root: &Path) -> Res<PathBuf> {
    let base = root.join(SYSTEM_DIR).join("attachments");
    fs::create_dir_all(&base).map_err(e)?;
    let dir = unique_path(&base, &now_ms().to_string(), "");
    fs::create_dir_all(&dir).map_err(e)?;
    Ok(dir)
}

#[derive(Serialize)]
struct Attachment {
    path: String,
    name: String,
    size: u64,
}

/// Copies files (dropped from Explorer) into the attachments area for a note.
#[tauri::command]
async fn attach_files(state: State<'_, AppState>, paths: Vec<String>) -> Res<Vec<Attachment>> {
    let root = vault(&state)?;
    tauri::async_runtime::spawn_blocking(move || attach_blocking(&root, &paths))
        .await
        .map_err(e)?
}

fn attach_blocking(root: &Path, paths: &[String]) -> Res<Vec<Attachment>> {
    let dir = new_attachment_dir(root)?;
    let mut out = vec![];
    for raw in paths {
        let src = PathBuf::from(raw);
        if !src.is_file() {
            continue; // folders can't go inside a note
        }
        let name = src.file_name().ok_or("Bad path")?.to_string_lossy().to_string();
        let (title, suffix) = split_name(&name, false);
        let dest = unique_path(&dir, &sanitize(&title), &suffix);
        let size = fs::copy(&src, &dest).map_err(|err| format!("{name}: {err}"))?;
        out.push(Attachment { path: to_rel(root, &dest), name, size });
    }
    if out.is_empty() {
        let _ = fs::remove_dir(&dir);
        return Err("Only files (not folders) can be put inside a note".into());
    }
    Ok(out)
}

// ---------- open-Vault shortcut ----------

#[tauri::command]
fn get_hotkey(app: AppHandle) -> String {
    #[cfg(desktop)]
    return load_config(&app).hotkey.unwrap_or_else(|| hotkey::DEFAULT_HOTKEY.into());
    #[cfg(mobile)]
    {
        let _ = app;
        String::new()
    }
}

#[tauri::command]
fn set_hotkey(app: AppHandle, hotkey: String) -> Res<()> {
    #[cfg(desktop)]
    {
        let old = get_hotkey(app.clone());
        if let Err(err) = hotkey::register(&app, &hotkey) {
            let _ = hotkey::register(&app, &old);
            return Err(err);
        }
        save_config(&app, &Config { hotkey: Some(hotkey.clone()), ..load_config(&app) })?;
        hotkey::apply_to_start_menu(hotkey);
        Ok(())
    }
    #[cfg(mobile)]
    {
        let _ = (app, hotkey);
        Err("Not available on the phone".into())
    }
}

#[tauri::command]
fn quit_app(app: AppHandle) {
    app.exit(0);
}

#[tauri::command]
fn app_platform() -> &'static str {
    if cfg!(target_os = "android") {
        "android"
    } else if cfg!(target_os = "ios") {
        "ios"
    } else {
        "desktop"
    }
}

// ---------- trash ----------

fn dir_size(p: &Path) -> u64 {
    match fs::symlink_metadata(p) {
        Ok(m) if m.is_dir() => fs::read_dir(p)
            .map(|rd| rd.flatten().map(|en| dir_size(&en.path())).sum())
            .unwrap_or(0),
        Ok(m) => m.len(),
        Err(_) => 0,
    }
}

#[derive(Serialize)]
struct TrashInfo {
    count: usize,
    bytes: u64,
}

#[tauri::command]
fn trash_info(state: State<AppState>) -> Res<TrashInfo> {
    let trash = vault(&state)?.join(SYSTEM_DIR).join("trash");
    let entries: Vec<_> = fs::read_dir(&trash).map(|rd| rd.flatten().collect()).unwrap_or_default();
    Ok(TrashInfo { count: entries.len(), bytes: entries.iter().map(|en| dir_size(&en.path())).sum() })
}

/// Permanently deletes everything in the vault trash.
#[tauri::command]
fn empty_trash(state: State<AppState>) -> Res<()> {
    let trash = vault(&state)?.join(SYSTEM_DIR).join("trash");
    let mut failed = 0;
    for en in fs::read_dir(&trash).map_err(e)?.flatten() {
        let p = en.path();
        let r = if p.is_dir() { fs::remove_dir_all(&p) } else { fs::remove_file(&p) };
        if r.is_err() {
            failed += 1;
        }
    }
    if failed > 0 {
        return Err(format!("{failed} item(s) couldn't be removed (open in another program?)"));
    }
    Ok(())
}

// ---------- open / reveal ----------

#[tauri::command]
fn abs_path(state: State<AppState>, path: String) -> Res<String> {
    let root = vault(&state)?;
    Ok(resolve(&root, &path)?.to_string_lossy().to_string())
}

#[tauri::command]
fn open_item(app: AppHandle, state: State<AppState>, path: String) -> Res<()> {
    let root = vault(&state)?;
    let p = resolve(&root, &path)?;
    app.opener()
        .open_path(p.to_string_lossy().to_string(), None::<&str>)
        .map_err(e)
}

#[tauri::command]
fn reveal_item(app: AppHandle, state: State<AppState>, path: String) -> Res<()> {
    let root = vault(&state)?;
    app.opener()
        .reveal_item_in_dir(resolve(&root, &path)?)
        .map_err(e)
}

#[tauri::command]
fn open_url(app: AppHandle, url: String) -> Res<()> {
    let lower = url.to_lowercase();
    if !(lower.starts_with("http://") || lower.starts_with("https://") || lower.starts_with("mailto:")) {
        return Err("Only web links can be opened".into());
    }
    app.opener().open_url(url, None::<&str>).map_err(e)
}

// ---------- search (v1: plain scan; FTS + semantic index come in a later phase) ----------

fn walk(root: &Path, dir: &Path, out: &mut Vec<PathBuf>) {
    if let Ok(rd) = fs::read_dir(dir) {
        for d in rd.flatten() {
            if is_hidden(&d.file_name().to_string_lossy()) {
                continue;
            }
            let p = d.path();
            if p.is_dir() {
                out.push(p.clone());
                walk(root, &p, out);
            } else {
                out.push(p);
            }
        }
    }
}

#[tauri::command]
async fn search(state: State<'_, AppState>, query: String, folder: Option<String>) -> Res<Vec<Item>> {
    let root = vault(&state)?;
    let locks = state.locks.lock().unwrap().clone();
    let mut items = tauri::async_runtime::spawn_blocking(move || search_blocking(root, query, folder))
        .await
        .map_err(e)??;
    annotate_locks(&mut items, &locks);
    Ok(items)
}

fn search_blocking(root: PathBuf, query: String, folder: Option<String>) -> Res<Vec<Item>> {
    let base = match folder.as_deref() {
        Some(f) if !f.is_empty() => resolve(&root, f)?,
        _ => root.clone(),
    };

    let mut kinds: Vec<String> = vec![];
    let mut terms: Vec<String> = vec![];
    for tok in query.split_whitespace() {
        let lower = tok.to_lowercase();
        if let Some(k) = lower.strip_prefix("type:") {
            let k = k.trim_end_matches('s');
            kinds.push(match k {
                "image" | "pic" | "picture" => "photo".into(),
                "url" => "link".into(),
                "msg" => "message".into(),
                "file" | "document" | "pdf" => "doc".into(),
                "whiteboard" | "drawing" => "board".into(),
                other => other.into(),
            });
        } else {
            terms.push(lower);
        }
    }
    if terms.is_empty() && kinds.is_empty() {
        return Ok(vec![]);
    }

    let mut paths = vec![];
    walk(&root, &base, &mut paths);

    let mut scored: Vec<(i32, Item)> = paths
        .iter()
        .filter_map(|p| make_item(&root, p))
        .filter(|(item, _)| kinds.is_empty() || kinds.iter().any(|k| k == &item.kind))
        .filter_map(|(item, text)| {
            let title = item.title.to_lowercase();
            let body = text.unwrap_or_default().to_lowercase();
            let folder = item.path.to_lowercase();
            let mut score = 0;
            for t in &terms {
                if title.contains(t.as_str()) {
                    score += if title.starts_with(t.as_str()) { 12 } else { 8 };
                } else if body.contains(t.as_str()) {
                    score += 3;
                } else if folder.contains(t.as_str()) {
                    score += 1;
                } else {
                    return None;
                }
            }
            Some((score, item))
        })
        .collect();

    scored.sort_by(|a, b| b.0.cmp(&a.0).then(b.1.modified.cmp(&a.1.modified)));
    Ok(scored.into_iter().take(300).map(|(_, i)| i).collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolve_blocks_escapes() {
        let root = Path::new("C:/vault");
        assert!(resolve(root, "Inbox/a.md").is_ok());
        assert!(resolve(root, "").is_ok());
        assert!(resolve(root, "../secret").is_err());
        assert!(resolve(root, "Inbox/../../x").is_err());
        assert!(resolve(root, "C:/Windows").is_err());
    }

    #[test]
    fn names_split_and_classify() {
        assert_eq!(split_name("chat.message.md", false), ("chat".into(), ".message.md".into()));
        assert_eq!(split_name("photo.JPG", false), ("photo".into(), ".JPG".into()));
        assert_eq!(split_name(".hidden", false), (".hidden".into(), "".into()));
        assert_eq!(split_name("my.folder", true), ("my.folder".into(), "".into()));
        assert_eq!(kind_of(".message.md", false), "message");
        assert_eq!(kind_of(".MP4", false), "video");
        assert_eq!(kind_of(".url", false), "link");
        assert_eq!(kind_of(".pdf", false), "doc");
        assert_eq!(split_name("Trip.note.html", false), ("Trip".into(), ".note.html".into()));
        assert_eq!(kind_of(".note.html", false), "note");
        assert_eq!(kind_of(".excalidraw", false), "board");
    }

    #[test]
    fn rich_note_text() {
        let html = r#"<h1>Trip</h1><p>Pack <mark>passport</mark> &amp; tickets</p><ul><li><p>a</p></li></ul><img src="data:image/png;base64,AAAA">"#;
        assert_eq!(html_to_text(html), "Trip\nPack passport & tickets\na");
    }

    #[test]
    fn percent_decoding() {
        assert_eq!(percent_decode("Photos%2F2025"), "Photos/2025");
        assert_eq!(percent_decode("caf%C3%A9%20pic.jpg"), "café pic.jpg");
        assert_eq!(percent_decode("100%"), "100%");
        assert_eq!(percent_decode("%é%zz"), "%é%zz");
    }

    #[test]
    fn attachments_are_copied_into_hidden_area() {
        let root = std::env::temp_dir().join(format!("vault-attach-test-{}", now_ms()));
        fs::create_dir_all(&root).unwrap();
        let src = root.join("Report.pdf");
        fs::write(&src, b"hello").unwrap();
        let out = attach_blocking(&root, &[src.to_string_lossy().to_string(), root.to_string_lossy().to_string()]).unwrap();
        assert_eq!(out.len(), 1); // the folder was skipped
        assert!(out[0].path.starts_with(".vault/attachments/") && out[0].path.ends_with("/Report.pdf"));
        assert_eq!((out[0].name.as_str(), out[0].size), ("Report.pdf", 5));
        assert_eq!(fs::read(resolve(&root, &out[0].path).unwrap()).unwrap(), b"hello");
        assert!(attach_blocking(&root, &[root.to_string_lossy().to_string()]).is_err());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn sanitize_names() {
        assert_eq!(sanitize("a/b:c?"), "a b c");
        assert_eq!(sanitize("  ...  "), "Untitled");
        assert_eq!(sanitize("trip. "), "trip");
    }

    #[test]
    fn message_front_matter() {
        let (f, body) = parse_message("---\nsender: Sam\nsource: WhatsApp\n---\nhello\nthere\n");
        assert_eq!(f[0], ("sender".into(), "Sam".into()));
        assert_eq!(body, "hello\nthere\n");
        assert_eq!(parse_url_file("[InternetShortcut]\r\nURL=https://x.com\r\n").as_deref(), Some("https://x.com"));
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();
    // Must come first: a second launch (e.g. the shortcut while Vault is open) just focuses this window.
    #[cfg(desktop)]
    let builder = builder
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| hotkey::show_main(app)))
        .plugin(hotkey::plugin());
    builder
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .manage(AppState::default())
        .manage(updater::UpdateState::default())
        .setup(|app| {
            let handle = app.handle().clone();
            let state = handle.state::<AppState>();
            match load_config(&handle).vault_path.map(PathBuf::from) {
                Some(p) if p.is_dir() => {
                    let _ = activate_vault(&handle, &state, p);
                }
                // Phones have no folder picker: keep the vault in the app's own storage.
                _ if cfg!(mobile) => {
                    if let Ok(dir) = handle.path().app_data_dir() {
                        let p = dir.join("Vault");
                        let fresh = !p.exists();
                        if fs::create_dir_all(&p).is_ok() {
                            if fresh {
                                let _ = fs::create_dir_all(p.join("Inbox"));
                            }
                            let _ = activate_vault(&handle, &state, p.clone());
                            let _ = save_config(
                                &handle,
                                &Config { vault_path: Some(p.to_string_lossy().to_string()), ..load_config(&handle) },
                            );
                        }
                    }
                }
                _ => {}
            }
            #[cfg(desktop)]
            {
                let keys = get_hotkey(handle.clone());
                // Another program may already own the keys; the Start-menu shortcut still works then.
                let _ = hotkey::register(&handle, &keys);
                if !cfg!(debug_assertions) {
                    hotkey::apply_to_start_menu(keys);
                }
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_vault,
            default_vault_path,
            set_vault,
            list_folders,
            list_items,
            get_item,
            set_lock,
            set_folder_order,
            create_folder,
            rename_entry,
            delete_entry,
            move_entry,
            create_note,
            create_board,
            read_text,
            write_text,
            save_link,
            update_link,
            save_message,
            import_files,
            abs_path,
            open_item,
            reveal_item,
            open_url,
            search,
            updater::update_status,
            updater::start_update,
            updater::install_update,
            updater::reveal_phone_apk,
            import_bytes,
            trash_info,
            empty_trash,
            quit_app,
            app_platform,
            attach_files,
            get_hotkey,
            set_hotkey,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
