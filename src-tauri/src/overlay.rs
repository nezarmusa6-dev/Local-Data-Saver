//! Screen overlays (desktop only), opened by their shortcuts (see hotkey.rs):
//! - Draw: a see-through window over the whole screen to draw and highlight on. Its shortcut opens
//!   it, and pressing it again wipes the marks and closes it.
//!   It has two modes: Draw (the pen takes the mouse) and Use screen (clicks, scrolling and video
//!   controls go through to the apps underneath while the marks stay on top; only the toolbar
//!   still takes the mouse, so it can switch back).
//! - Snip: takes a picture of the screen first, then shows it in a window over the screen so a part
//!   can be picked, zoomed to fill the screen and drawn on. Closing saves it into the vault.
//!
//! Both windows load the normal page; the page sees the window's label and shows the overlay.

use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, Runtime, WebviewUrl, WebviewWindowBuilder};

pub const DRAW: &str = "overlay-draw";
pub const SNIP: &str = "overlay-snip";

/// The screen picture the snip window shows: (width, height, RGBA pixels).
static SHOT: Mutex<Option<(u32, u32, Vec<u8>)>> = Mutex::new(None);

/// Position and size of the screen the mouse is on.
fn screen_under_cursor<R: Runtime>(app: &AppHandle<R>) -> Option<(PhysicalPosition<i32>, PhysicalSize<u32>)> {
    let p = app.cursor_position().ok();
    let m = p
        .and_then(|p| app.monitor_from_point(p.x, p.y).ok().flatten())
        .or_else(|| app.primary_monitor().ok().flatten())?;
    Some((*m.position(), *m.size()))
}

fn open<R: Runtime>(app: &AppHandle<R>, label: &str, at: (PhysicalPosition<i32>, PhysicalSize<u32>)) -> tauri::Result<()> {
    let w = WebviewWindowBuilder::new(app, label, WebviewUrl::App("index.html".into()))
        .title("Vault overlay")
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .resizable(false)
        .visible(false)
        .build()?;
    w.set_position(at.0)?;
    w.set_size(at.1)?;
    w.show()?;
    w.set_focus()?;
    Ok(())
}

/// Draw shortcut: opens the overlay, or (when it is open) throws the marks away and closes it.
pub fn toggle_draw<R: Runtime>(app: &AppHandle<R>) {
    if let Some(w) = app.get_webview_window(DRAW) {
        *PASS.lock().unwrap() = None;
        let _ = w.destroy();
        return;
    }
    if let Some(at) = screen_under_cursor(app) {
        let _ = open(app, DRAW, at);
    }
}

/// Snip shortcut: takes the picture and opens the snip window. When it is already open, asks it
/// to finish (save what was drawn, or cancel when nothing was picked yet).
pub fn toggle_snip<R: Runtime>(app: &AppHandle<R>) {
    if app.get_webview_window(SNIP).is_some() {
        let _ = app.emit_to(SNIP, "overlay-toggle", ());
        return;
    }
    let app = app.clone();
    // Taking the picture takes a moment: keep it off the thread that handles the shortcut.
    std::thread::spawn(move || {
        let Some(at) = screen_under_cursor(&app) else { return };
        match capture(at.0.x + at.1.width as i32 / 2, at.0.y + at.1.height as i32 / 2) {
            Ok(shot) => *SHOT.lock().unwrap() = Some(shot),
            Err(_) => return,
        }
        // Marks on the draw overlay are in the picture now; the overlay itself is no longer needed.
        if let Some(w) = app.get_webview_window(DRAW) {
            *PASS.lock().unwrap() = None;
            let _ = w.destroy();
        }
        let _ = open(&app, SNIP, at);
    });
}

#[cfg(windows)]
fn capture(x: i32, y: i32) -> Result<(u32, u32, Vec<u8>), String> {
    let m = xcap::Monitor::from_point(x, y).map_err(|e| e.to_string())?;
    let img = m.capture_image().map_err(|e| e.to_string())?;
    Ok((img.width(), img.height(), img.into_raw()))
}

#[cfg(not(windows))]
fn capture(_x: i32, _y: i32) -> Result<(u32, u32, Vec<u8>), String> {
    Err("Snipping works on Windows only".into())
}

/// The screen picture for the snip window: width and height (u32, little-endian), then RGBA pixels.
pub fn shot_bytes() -> Result<Vec<u8>, String> {
    let guard = SHOT.lock().unwrap();
    let (w, h, px) = guard.as_ref().ok_or("No screen picture")?;
    let mut out = Vec::with_capacity(8 + px.len());
    out.extend_from_slice(&w.to_le_bytes());
    out.extend_from_slice(&h.to_le_bytes());
    out.extend_from_slice(px);
    Ok(out)
}

/// Closes an overlay window.
pub fn close<R: Runtime>(window: &tauri::WebviewWindow<R>) {
    if window.label() == DRAW {
        *PASS.lock().unwrap() = None;
    }
    if window.label() == SNIP {
        *SHOT.lock().unwrap() = None;
    }
    if window.label().starts_with("overlay-") {
        let _ = window.destroy();
    }
}

/// Use-screen mode of the draw overlay: the toolbar's place in the window (physical pixels:
/// left, top, right, bottom). `None` = Draw mode.
static PASS: Mutex<Option<(f64, f64, f64, f64)>> = Mutex::new(None);

/// Turns Use-screen mode on or off. While on, a small loop watches the mouse: over the toolbar
/// the window takes clicks, anywhere else they go through to what is underneath.
pub fn set_pass_through<R: Runtime>(window: &tauri::WebviewWindow<R>, bar: Option<(f64, f64, f64, f64)>) {
    if window.label() != DRAW {
        return;
    }
    let scale = window.scale_factor().unwrap_or(1.0);
    let bar = bar.map(|(l, t, r, b)| (l * scale, t * scale, r * scale, b * scale));
    let was_on = std::mem::replace(&mut *PASS.lock().unwrap(), bar).is_some();
    if bar.is_none() {
        let _ = window.set_ignore_cursor_events(false);
        return;
    }
    if was_on {
        return; // the loop is already running; it picks up the new toolbar place
    }
    let w = window.clone();
    std::thread::spawn(move || {
        let mut ignoring: Option<bool> = None;
        loop {
            let Some((l, t, r, b)) = *PASS.lock().unwrap() else { break };
            let (Ok(cur), Ok(pos)) = (w.cursor_position(), w.inner_position()) else { break };
            let (x, y) = (cur.x - pos.x as f64, cur.y - pos.y as f64);
            let over_bar = x >= l && x <= r && y >= t && y <= b;
            if ignoring != Some(!over_bar) {
                if w.set_ignore_cursor_events(!over_bar).is_err() {
                    break; // window closed
                }
                ignoring = Some(!over_bar);
            }
            std::thread::sleep(std::time::Duration::from_millis(30));
        }
    });
}
