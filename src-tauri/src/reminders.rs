//! Reminders on items (desktop): `<vault>/.vault/reminders.json`, checked every few seconds by a
//! background thread. A due reminder shows a Windows notification and tells the window, which
//! offers to open the item. Reminders missed while the PC was off fire at the next start.

use serde::{Deserialize, Serialize};
use std::fs;
use std::path::Path;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, Runtime};
use tauri_plugin_notification::NotificationExt;

const FILE: &str = "reminders.json";

/// Held around every read-change-write of the reminders file, so the checker and the window
/// never overwrite each other's changes.
pub static LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

#[derive(Serialize, Deserialize, Clone)]
pub struct Reminder {
    pub id: u64,
    /// Vault path of the item it is about.
    pub path: String,
    pub title: String,
    /// When it is due (unix ms).
    pub at: u64,
    #[serde(default)]
    pub message: String,
}

pub fn load(root: &Path, system_dir: &str) -> Vec<Reminder> {
    fs::read_to_string(root.join(system_dir).join(FILE))
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

pub fn save(root: &Path, system_dir: &str, list: &[Reminder]) -> Result<(), String> {
    let dir = root.join(system_dir);
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let json = serde_json::to_string_pretty(list).map_err(|e| e.to_string())?;
    fs::write(dir.join(FILE), json).map_err(|e| e.to_string())
}

/// After a rename or move, points reminders at the new path.
pub fn follow(root: &Path, system_dir: &str, old: &str, new: &str) -> Result<(), String> {
    let _g = LOCK.lock().unwrap();
    let mut list = load(root, system_dir);
    let mut changed = false;
    for r in &mut list {
        if r.path == old {
            r.path = new.to_string();
            if let Some(name) = new.rsplit('/').next() {
                r.title = crate::split_name(name, false).0;
            }
            changed = true;
        } else if let Some(rest) = r.path.strip_prefix(old).filter(|r| r.starts_with('/')) {
            r.path = format!("{new}{rest}");
            changed = true;
        }
    }
    if changed { save(root, system_dir, &list) } else { Ok(()) }
}

/// Starts the checker. `current_vault` returns the open vault, if any.
pub fn start<R: Runtime>(app: AppHandle<R>, system_dir: &'static str, current_vault: fn(&AppHandle<R>) -> Option<std::path::PathBuf>) {
    std::thread::spawn(move || loop {
        if let Some(root) = current_vault(&app) {
            let _g = LOCK.lock().unwrap();
            let now = crate::now_ms() as u64;
            let list = load(&root, system_dir);
            let (due, later): (Vec<_>, Vec<_>) = list.into_iter().partition(|r| r.at <= now);
            if !due.is_empty() && save(&root, system_dir, &later).is_ok() {
                for r in due {
                    let body = if r.message.is_empty() { r.title.clone() } else { format!("{}\n{}", r.title, r.message) };
                    let _ = app.notification().builder().title("Vault reminder").body(body).show();
                    let _ = app.emit("reminder-due", &r);
                }
                // Flash Vault in the taskbar too, so the reminder can't be missed.
                if let Some(w) = app.get_webview_window("main") {
                    let _ = w.request_user_attention(Some(tauri::UserAttentionType::Informational));
                }
            }
        }
        std::thread::sleep(Duration::from_secs(15));
    });
}
