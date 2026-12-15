//! System-wide keyboard shortcut that brings the Vault window to the front (desktop only).
//!
//! Two layers, so the shortcut works whether or not Vault is already running:
//! - while running: a global hotkey registered by the app shows and focuses the window;
//! - while closed: the same keys are set on the Start-menu shortcut (Vault.lnk), so Windows
//!   launches the app. If it was in fact running, the single-instance plugin hands the launch
//!   over to the open window instead of starting a second copy.

use tauri::{AppHandle, Manager, Runtime};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};

pub const DEFAULT_HOTKEY: &str = "Ctrl+Alt+V";

pub fn show_main<R: Runtime>(app: &AppHandle<R>) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

pub fn plugin<R: Runtime>() -> tauri::plugin::TauriPlugin<R> {
    tauri_plugin_global_shortcut::Builder::new()
        .with_handler(|app, _shortcut, event| {
            if event.state() == ShortcutState::Pressed {
                show_main(app);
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

/// Swaps the app-wide hotkey. An empty string turns it off.
pub fn register<R: Runtime>(app: &AppHandle<R>, hotkey: &str) -> Result<(), String> {
    let gs = app.global_shortcut();
    let _ = gs.unregister_all();
    if hotkey.is_empty() {
        return Ok(());
    }
    let sc = validate(hotkey)?;
    gs.register(sc).map_err(|e| {
        format!("{hotkey} is already used by another program ({e}). Pick a different one.")
    })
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
