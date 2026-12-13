//! Local "update from source": rebuilds the app from the project folder on this PC and installs it.
//! No servers involved: `npm run release` builds a new installer, which is then run in passive mode
//! (`/P` = progress bar only, `/R` = relaunch the app when done).

use serde::Serialize;
use std::collections::VecDeque;
use std::fs;
use std::io::{BufRead, BufReader, Read};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::AppHandle;

/// Project root as it was when this build was made (src-tauri/..).
const BUILD_PROJECT_DIR: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/..");
const LOG_LINES: usize = 300;

#[derive(Default)]
pub struct UpdateState {
    inner: Arc<Mutex<Inner>>,
}

#[derive(Default)]
struct Inner {
    phase: Phase,
    log: VecDeque<String>,
    installer: Option<String>,
    phone_apk: Option<String>,
    started_ms: u64,
}

#[derive(Default, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
enum Phase {
    #[default]
    Idle,
    Building,
    Ready,
    Failed,
}

#[derive(Serialize)]
pub struct UpdateStatus {
    version: String,
    project_dir: String,
    project_found: bool,
    changes_pending: bool,
    phase: Phase,
    installer: Option<String>,
    log: Vec<String>,
    started_ms: u64,
    android_ready: bool,
    phone_apk: Option<String>,
}

/// The newest phone app file made by `npm run release -- --android`: (version, path).
fn latest_phone_apk(project: &Path) -> Option<(String, PathBuf)> {
    let dir = project.join("phone-build");
    let json: serde_json::Value = serde_json::from_str(&fs::read_to_string(dir.join("latest.json")).ok()?).ok()?;
    let file = dir.join(json["file"].as_str()?);
    file.is_file().then(|| (json["version"].as_str().unwrap_or("").to_string(), file))
}

/// Opens File Explorer with the newest phone app file selected, ready to send to the phone.
#[tauri::command]
pub fn reveal_phone_apk(app: AppHandle) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    let (_, file) = latest_phone_apk(&project_dir()).ok_or("No phone app file yet. Tick “Also make the phone app” and update.")?;
    app.opener().reveal_item_in_dir(file).map_err(|e| e.to_string())
}

/// Is the Android toolchain installed (so the phone app can be built too)?
fn android_ready() -> bool {
    let mut candidates: Vec<PathBuf> = vec![PathBuf::from(r"D:\Android\Sdk")];
    if let Ok(p) = std::env::var("ANDROID_HOME") {
        candidates.push(PathBuf::from(p));
    }
    if let Ok(p) = std::env::var("LOCALAPPDATA") {
        candidates.push(PathBuf::from(p).join("Android").join("Sdk"));
    }
    candidates.iter().any(|p| p.join("ndk").is_dir() && p.join("platforms").is_dir())
}

fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

fn project_dir() -> PathBuf {
    let p = PathBuf::from(BUILD_PROJECT_DIR);
    fs::canonicalize(&p).map(strip_verbatim).unwrap_or(p)
}

/// `canonicalize` on Windows returns `\\?\C:\...`, which cmd.exe cannot use as a working directory.
fn strip_verbatim(p: PathBuf) -> PathBuf {
    let s = p.to_string_lossy();
    match s.strip_prefix(r"\\?\") {
        Some(rest) => PathBuf::from(rest),
        None => p,
    }
}

/// Rust build output folder: `target-dir` from src-tauri/.cargo/config.toml (kept outside OneDrive), else src-tauri/target.
fn target_dir(project: &Path) -> PathBuf {
    let tauri_dir = project.join("src-tauri");
    let configured = fs::read_to_string(tauri_dir.join(".cargo").join("config.toml"))
        .ok()
        .and_then(|cfg| {
            cfg.lines().find_map(|line| {
                let rest = line.trim().strip_prefix("target-dir")?.trim_start().strip_prefix('=')?.trim();
                Some(rest.trim_matches('"').to_string())
            })
        });
    match configured {
        Some(dir) => tauri_dir.join(dir), // join keeps absolute paths as they are
        None => tauri_dir.join("target"),
    }
}

fn is_project(dir: &Path) -> bool {
    dir.join("package.json").is_file() && dir.join("src-tauri").join("tauri.conf.json").is_file()
}

fn newest_mtime(path: &Path, newest: &mut SystemTime) {
    let Ok(meta) = fs::metadata(path) else { return };
    if meta.is_dir() {
        if let Ok(rd) = fs::read_dir(path) {
            for entry in rd.flatten() {
                newest_mtime(&entry.path(), newest);
            }
        }
    } else if let Ok(m) = meta.modified() {
        if m > *newest {
            *newest = m;
        }
    }
}

/// True when app source files are newer than the running executable.
fn changes_pending(dir: &Path) -> bool {
    let Ok(exe_time) = std::env::current_exe().and_then(|e| fs::metadata(e)).and_then(|m| m.modified()) else {
        return false;
    };
    let mut newest = UNIX_EPOCH;
    for rel in [
        "src",
        "index.html",
        "scripts",
        "src-tauri/src",
        "src-tauri/capabilities",
        "src-tauri/Cargo.toml",
        "src-tauri/icons",
    ] {
        newest_mtime(&dir.join(rel), &mut newest);
    }
    newest > exe_time
}

fn strip_ansi(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut chars = s.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '\u{1b}' {
            if chars.peek() == Some(&'[') {
                chars.next();
                for t in chars.by_ref() {
                    if t.is_ascii_alphabetic() {
                        break;
                    }
                }
            } else if chars.peek() == Some(&']') {
                // OSC sequence (e.g. hyperlinks): skip to BEL or ESC \
                for t in chars.by_ref() {
                    if t == '\u{7}' || t == '\\' {
                        break;
                    }
                }
            }
        } else {
            out.push(c);
        }
    }
    out
}

fn push_log(inner: &Arc<Mutex<Inner>>, raw: &str) {
    // Progress output rewrites the line with '\r'; keep only the final state of each line.
    let line = raw.rsplit('\r').find(|s| !s.trim().is_empty()).unwrap_or("");
    let line = strip_ansi(line).trim_end().to_string();
    if line.is_empty() {
        return;
    }
    let mut g = inner.lock().unwrap();
    if let Some(path) = line.strip_prefix("VAULT_INSTALLER=") {
        g.installer = Some(path.trim().to_string());
    }
    if let Some(path) = line.strip_prefix("VAULT_APK=") {
        g.phone_apk = Some(path.trim().to_string());
    }
    g.log.push_back(line);
    while g.log.len() > LOG_LINES {
        g.log.pop_front();
    }
}

fn pump<R: Read + Send + 'static>(stream: R, inner: Arc<Mutex<Inner>>) -> std::thread::JoinHandle<()> {
    std::thread::spawn(move || {
        let mut reader = BufReader::new(stream);
        let mut buf = Vec::new();
        while reader.read_until(b'\n', &mut buf).map(|n| n > 0).unwrap_or(false) {
            push_log(&inner, &String::from_utf8_lossy(&buf));
            buf.clear();
        }
    })
}

#[tauri::command]
pub fn update_status(app: AppHandle, state: tauri::State<UpdateState>) -> UpdateStatus {
    let dir = project_dir();
    let found = is_project(&dir);
    let g = state.inner.lock().unwrap();
    UpdateStatus {
        version: app.package_info().version.to_string(),
        project_dir: dir.to_string_lossy().to_string(),
        project_found: found,
        changes_pending: found && changes_pending(&dir),
        phase: g.phase,
        installer: g.installer.clone(),
        log: g.log.iter().cloned().collect(),
        started_ms: g.started_ms,
        android_ready: android_ready(),
        phone_apk: latest_phone_apk(&dir).map(|(v, _)| v),
    }
}

#[tauri::command]
pub fn start_update(state: tauri::State<UpdateState>, android: bool) -> Result<(), String> {
    let dir = project_dir();
    if !is_project(&dir) {
        return Err(format!("Project folder not found at {}", dir.display()));
    }
    let inner = state.inner.clone();
    {
        let mut g = inner.lock().unwrap();
        if g.phase == Phase::Building {
            return Err("An update is already being built".into());
        }
        g.phase = Phase::Building;
        g.log.clear();
        g.installer = None;
        g.phone_apk = None;
        g.started_ms = now_ms();
    }

    // Make sure the Rust toolchain is reachable even if the app was started from the Start menu.
    let mut path_var = std::env::var("PATH").unwrap_or_default();
    if let Ok(home) = std::env::var("USERPROFILE") {
        path_var = format!("{home}\\.cargo\\bin;{path_var}");
    }

    let mut cmd = Command::new("cmd");
    cmd.args(["/C", "npm", "run", "release"]);
    if android {
        cmd.args(["--", "--android"]);
    }
    cmd
        .current_dir(&dir)
        .env("PATH", path_var)
        .env("CARGO_TERM_COLOR", "never")
        .env("NO_COLOR", "1")
        .env("FORCE_COLOR", "0")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }

    let mut child = match cmd.spawn() {
        Ok(c) => c,
        Err(err) => {
            let mut g = inner.lock().unwrap();
            g.phase = Phase::Failed;
            g.log.push_back(format!("Could not start the build: {err}"));
            return Err(err.to_string());
        }
    };

    let out = pump(child.stdout.take().unwrap(), inner.clone());
    let err = pump(child.stderr.take().unwrap(), inner.clone());
    std::thread::spawn(move || {
        let status = child.wait();
        let _ = out.join();
        let _ = err.join();
        let mut g = inner.lock().unwrap();
        let ok = matches!(status, Ok(s) if s.success()) && g.installer.is_some();
        g.phase = if ok { Phase::Ready } else { Phase::Failed };
        if !ok {
            g.log.push_back("Build failed. Nothing was installed; the current version keeps working.".into());
        }
    });
    Ok(())
}

#[tauri::command]
pub fn install_update(app: AppHandle, state: tauri::State<UpdateState>) -> Result<(), String> {
    let installer = {
        let g = state.inner.lock().unwrap();
        if g.phase != Phase::Ready {
            return Err("No update is ready to install".into());
        }
        g.installer.clone().ok_or("No installer found")?
    };
    // Only ever run an installer produced by this project's own build.
    let bundle_dir = target_dir(&project_dir()).join("release").join("bundle").join("nsis");
    let path = PathBuf::from(&installer);
    let canonical = fs::canonicalize(&path).map(strip_verbatim).map_err(|e| e.to_string())?;
    let bundle_dir = fs::canonicalize(&bundle_dir).map(strip_verbatim).map_err(|e| e.to_string())?;
    if !canonical.starts_with(&bundle_dir) || !installer.to_lowercase().ends_with("-setup.exe") {
        return Err("Refusing to run an installer from outside the project build folder".into());
    }

    Command::new(&canonical).args(["/P", "/R"]).spawn().map_err(|e| e.to_string())?;
    // Quit so the installer can replace our files; it relaunches the new version when finished.
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(400));
        app.exit(0);
    });
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_build_folder() {
        let dir = std::env::temp_dir().join(format!("vault-upd-{}", now_ms()));
        fs::create_dir_all(dir.join("src-tauri").join(".cargo")).unwrap();
        assert_eq!(target_dir(&dir), dir.join("src-tauri").join("target"));
        fs::write(
            dir.join("src-tauri").join(".cargo").join("config.toml"),
            "[build]\ntarget-dir = \"D:/VaultBuild/target\"\n",
        )
        .unwrap();
        assert_eq!(target_dir(&dir), PathBuf::from("D:/VaultBuild/target"));
        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn ansi_and_progress_are_cleaned() {
        assert_eq!(strip_ansi("\u{1b}[1m\u{1b}[92mCompiling\u{1b}[0m x"), "Compiling x");
        let inner = Arc::new(Mutex::new(Inner::default()));
        push_log(&inner, "Building [=> ] 1/3\rBuilding [==>] 3/3\n");
        push_log(&inner, "VAULT_INSTALLER=C:\\p\\Vault_0.1.1_x64-setup.exe\r\n");
        let g = inner.lock().unwrap();
        assert_eq!(g.log[0], "Building [==>] 3/3");
        assert_eq!(g.installer.as_deref(), Some("C:\\p\\Vault_0.1.1_x64-setup.exe"));
    }
}
