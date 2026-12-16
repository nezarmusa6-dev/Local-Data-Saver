//! Keeps Vault alive in the tray so the open-Vault shortcut works even after the window is closed
//! (desktop only).
//!
//! - closing the window hides it; "Quit" in the tray menu really exits;
//! - Vault starts hidden when Windows starts (an `--hidden` launch), so the shortcut works from login.
//!
//! Both can be switched off ("background" in config.json); then closing the window quits as before.

use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager, Runtime, WindowEvent};
use tauri_plugin_autostart::{MacosLauncher, ManagerExt};

use crate::hotkey::show_main;

pub const HIDDEN_ARG: &str = "--hidden";

pub fn plugin<R: Runtime>() -> tauri::plugin::TauriPlugin<R> {
    tauri_plugin_autostart::init(MacosLauncher::LaunchAgent, Some(vec![HIDDEN_ARG]))
}

/// True when this launch came from Windows start-up and should stay in the tray.
pub fn started_hidden() -> bool {
    std::env::args().any(|a| a == HIDDEN_ARG)
}

/// Adds the tray icon and turns window-close into hide. `enabled` decides what close does.
pub fn setup<R: Runtime>(app: &AppHandle<R>, enabled: bool) -> tauri::Result<()> {
    let open = MenuItem::with_id(app, "open", "Open Vault", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Quit Vault", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open, &quit])?;
    let mut tray = TrayIconBuilder::with_id("vault")
        .tooltip("Vault")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, ev| match ev.id().as_ref() {
            "open" => show_main(app),
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, ev| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = ev {
                show_main(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;
    set_enabled(app, enabled);

    if let Some(w) = app.get_webview_window("main") {
        let handle = app.clone();
        let win = w.clone();
        w.on_window_event(move |ev| {
            if let WindowEvent::CloseRequested { api, .. } = ev
                && is_enabled(&handle)
            {
                api.prevent_close();
                let _ = win.hide();
            }
        });
    }
    Ok(())
}

struct Enabled(std::sync::atomic::AtomicBool);

fn is_enabled<R: Runtime>(app: &AppHandle<R>) -> bool {
    app.try_state::<Enabled>().is_some_and(|s| s.0.load(std::sync::atomic::Ordering::Relaxed))
}

/// Turns background mode on or off: the tray icon, close-to-tray and start with Windows.
pub fn set_enabled<R: Runtime>(app: &AppHandle<R>, on: bool) {
    match app.try_state::<Enabled>() {
        Some(s) => s.0.store(on, std::sync::atomic::Ordering::Relaxed),
        None => {
            app.manage(Enabled(on.into()));
        }
    }
    if let Some(tray) = app.tray_by_id("vault") {
        let _ = tray.set_visible(on);
    }
    // A dev build must not put itself in the Windows start-up list.
    if cfg!(debug_assertions) {
        return;
    }
    let al = app.autolaunch();
    let _ = if on { al.enable() } else { al.disable() };
}
