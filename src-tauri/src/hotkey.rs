//! System-wide keyboard shortcuts (desktop only): one brings the Vault window to the front, one
//! toggles the draw-on-screen overlay, one starts a snip (see overlay.rs).
//!
//! Two layers, so the shortcut works whether or not Vault is already running:
//! - while running: a global hotkey registered by the app shows and focuses the window;
//! - while closed: the same keys are set on the Start-menu shortcut (Vault.lnk), so Windows
//!   launches the app. If it was in fact running, the single-instance plugin hands the launch
//!   over to the open window instead of starting a second copy.

use std::sync::Mutex;
use tauri::{AppHandle, Manager, Runtime};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};

pub const DEFAULT_HOTKEY: &str = "Ctrl+Alt+V";
pub const DEFAULT_DRAW: &str = "Ctrl+Alt+D";
pub const DEFAULT_SNIP: &str = "Ctrl+Alt+S";

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Action {
    Open,
    Draw,
    Snip,
}

impl Action {
    pub fn parse(s: &str) -> Option<Action> {
        match s {
            "open" => Some(Action::Open),
            "draw" => Some(Action::Draw),
            "snip" => Some(Action::Snip),
            _ => None,
        }
    }
    fn label(self) -> &'static str {
        match self {
            Action::Open => "opening Vault",
            Action::Draw => "drawing on the screen",
            Action::Snip => "snipping",
        }
    }
}

/// The keys for each action ("" = turned off).
#[derive(Clone, serde::Serialize)]
pub struct Keys {
    pub open: String,
    pub draw: String,
    pub snip: String,
}

impl Keys {
    pub fn get_mut(&mut self, a: Action) -> &mut String {
        match a {
            Action::Open => &mut self.open,
            Action::Draw => &mut self.draw,
            Action::Snip => &mut self.snip,
        }
    }
    fn list(&self) -> [(Action, &str); 3] {
        [(Action::Open, &self.open), (Action::Draw, &self.draw), (Action::Snip, &self.snip)]
    }
}

/// Which registered shortcut (by id) runs which action.
static BINDINGS: Mutex<Vec<(u32, Action)>> = Mutex::new(Vec::new());

pub fn show_main<R: Runtime>(app: &AppHandle<R>) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

pub fn plugin<R: Runtime>() -> tauri::plugin::TauriPlugin<R> {
    tauri_plugin_global_shortcut::Builder::new()
        .with_handler(|app, shortcut, event| {
            if event.state() != ShortcutState::Pressed {
                return;
            }
            let action = BINDINGS.lock().unwrap().iter().find(|(id, _)| *id == shortcut.id()).map(|(_, a)| *a);
            match action {
                Some(Action::Draw) => crate::overlay::toggle_draw(app),
                Some(Action::Snip) => crate::overlay::toggle_snip(app),
                _ => show_main(app),
            }
        })
        .build()
}

/// Accepts "Ctrl+Alt+V"-style text: at least one of Ctrl/Alt, then exactly one key.
pub fn validate(hotkey: &str) -> Result<Shortcut, String> {
    if !hotkey.chars().all(|c| c.is_ascii_alphanumeric() || c == '+') {
        return Err("Use letters, numbers and + only".into());
    }
    let parts: Vec<&str> = hotkey.split('+').collect();
    let mods = &parts[..parts.len().saturating_sub(1)];
    let has = |m: &str| mods.iter().any(|p| p.eq_ignore_ascii_case(m));
    if !(has("ctrl") || has("alt")) {
        return Err("The shortcut needs Ctrl or Alt".into());
    }
    hotkey.parse::<Shortcut>().map_err(|e| format!("Not a valid shortcut: {e}"))
}

/// Registers every action's keys, replacing what was registered before. Keys that fail are
/// skipped (the others still work); the first problem is returned.
pub fn register_all<R: Runtime>(app: &AppHandle<R>, keys: &Keys) -> Result<(), String> {
    let gs = app.global_shortcut();
    let _ = gs.unregister_all();
    let mut bindings = BINDINGS.lock().unwrap();
    bindings.clear();
    let mut first_err: Option<String> = None;
    for (action, hotkey) in keys.list() {
        if hotkey.is_empty() {
            continue;
        }
        let res = validate(hotkey).and_then(|sc| {
            if let Some((_, other)) = bindings.iter().find(|(id, _)| *id == sc.id()) {
                return Err(format!("{hotkey} is already used for {}", other.label()));
            }
            gs.register(sc)
                .map(|_| sc)
                .map_err(|e| format!("{hotkey} is already used by another program ({e}). Pick a different one."))
        });
        match res {
            Ok(sc) => bindings.push((sc.id(), action)),
            Err(err) => {
                first_err.get_or_insert(err);
            }
        }
    }
    first_err.map_or(Ok(()), Err)
}

/// Puts the hotkey on the Start-menu shortcut so it also launches Vault when closed.
/// Runs in the background: it starts PowerShell, which takes a moment.
pub fn apply_to_start_menu(hotkey: String) {
    #[cfg(windows)]
    std::thread::spawn(move || {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        // The value comes in through an environment variable, never pasted into the script.
        let script = "$p = Join-Path ([Environment]::GetFolderPath('Programs')) 'Vault.lnk'; \
            if (Test-Path -LiteralPath $p) { \
              $s = (New-Object -ComObject WScript.Shell).CreateShortcut($p); \
              if ($s.Hotkey -ne $env:VAULT_HOTKEY) { $s.Hotkey = $env:VAULT_HOTKEY; $s.Save() } }";
        let _ = std::process::Command::new("powershell")
            .args(["-NoProfile", "-NonInteractive", "-Command", script])
            .env("VAULT_HOTKEY", &hotkey)
            .creation_flags(CREATE_NO_WINDOW)
            .status();
    });
    #[cfg(not(windows))]
    let _ = hotkey;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hotkey_rules() {
        assert!(validate("Ctrl+Alt+V").is_ok());
        assert!(validate("Ctrl+Shift+F1").is_ok());
        assert!(validate("Alt+Shift+Space").is_ok());
        assert!(validate("Shift+V").is_err());
        assert!(validate("V").is_err());
        assert!(validate("Ctrl+Alt+V'; rm").is_err());
    }
}
