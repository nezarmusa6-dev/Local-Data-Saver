//! Automatic backups (desktop): a full copy of the vault, once a day, into a "Vault Backup" folder.
//!
//! Each backup is a plain folder named by date and time ("2026-12-16 18.30") that you can open,
//! browse and delete like any folder. Files that didn't change since the previous backup are
//! hard links to it, not new copies, so a daily backup costs only the space of what changed.
//! Deleting any one backup folder never affects the others. A backup being written is named
//! "… (in progress)" and renamed when it is complete. A day with no changes makes no new backup.

use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, SystemTime};

pub const FOLDER_NAME: &str = "Vault Backup";
const IN_PROGRESS: &str = " (in progress)";
const EVERY: Duration = Duration::from_secs(24 * 60 * 60);

static RUNNING: AtomicBool = AtomicBool::new(false);
/// When the last backup run finished (made a backup or found nothing changed).
static LAST_RUN: Mutex<Option<SystemTime>> = Mutex::new(None);

/// Where backups go: `D:\Vault Backup` when there is a D: drive (a different drive than the
/// vault survives more accidents), otherwise next to the vault folder.
pub fn default_dir(vault: &Path) -> PathBuf {
    #[cfg(windows)]
    {
        let on_c = vault.to_string_lossy().to_uppercase().starts_with("C:");
        if on_c && Path::new("D:\\").is_dir() {
            return PathBuf::from("D:\\").join(FOLDER_NAME);
        }
    }
    vault.parent().unwrap_or(vault).join(FOLDER_NAME)
}

#[derive(Serialize)]
pub struct Info {
    pub dir: String,
    /// Finished backup folders, newest first.
    pub backups: Vec<String>,
    pub running: bool,
}

pub fn info(dir: &Path) -> Info {
    Info { dir: dir.to_string_lossy().into_owned(), backups: finished(dir), running: RUNNING.load(Ordering::Relaxed) }
}

fn finished(dir: &Path) -> Vec<String> {
    let mut out: Vec<String> = fs::read_dir(dir)
        .map(|rd| {
            rd.flatten()
                .filter(|d| d.path().is_dir())
                .map(|d| d.file_name().to_string_lossy().into_owned())
                .filter(|n| is_backup_name(n))
                .collect()
        })
        .unwrap_or_default();
    out.sort_by(|a, b| b.cmp(a));
    out
}

/// "2026-12-16 18.30" (optionally with "-2" etc. when two run in the same minute).
fn is_backup_name(n: &str) -> bool {
    let b = n.as_bytes();
    b.len() >= 16 && b[4] == b'-' && b[7] == b'-' && b[10] == b' ' && b[13] == b'.' && b[..4].iter().all(u8::is_ascii_digit)
}

fn stamp() -> String {
    // Local time without extra crates: ask Windows for it.
    #[cfg(windows)]
    {
        #[repr(C)]
        #[derive(Default)]
        struct SystemTimeW {
            year: u16,
            month: u16,
            dow: u16,
            day: u16,
            hour: u16,
            minute: u16,
            second: u16,
            ms: u16,
        }
        #[link(name = "kernel32")]
        unsafe extern "system" {
            fn GetLocalTime(t: *mut SystemTimeW);
        }
        let mut t = SystemTimeW::default();
        unsafe { GetLocalTime(&mut t) };
        format!("{:04}-{:02}-{:02} {:02}.{:02}", t.year, t.month, t.day, t.hour, t.minute)
    }
    #[cfg(not(windows))]
    {
        let s = SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
        format!("1970-01-01 00.00-{s}")
    }
}

/// Folders and files inside the vault's own `.vault` folder that are not worth backing up.
fn skip(rel: &Path) -> bool {
    let s = rel.to_string_lossy().replace('\\', "/");
    s == ".vault/trash" || s.starts_with(".vault/trash/") || s == ".vault/textindex.json" || s.ends_with(".tmp")
}

struct Counts {
    copied: usize,
    linked: usize,
}

fn mirror(src_root: &Path, src: &Path, dest_root: &Path, prev: Option<&Path>, n: &mut Counts) -> std::io::Result<()> {
    for d in fs::read_dir(src)?.flatten() {
        let p = d.path();
        let rel = p.strip_prefix(src_root).unwrap_or(&p).to_path_buf();
        if skip(&rel) {
            continue;
        }
        let ft = d.file_type()?;
        if ft.is_symlink() {
            continue;
        }
        let target = dest_root.join(&rel);
        if ft.is_dir() {
            fs::create_dir_all(&target)?;
            mirror(src_root, &p, dest_root, prev, n)?;
            continue;
        }
        let meta = d.metadata()?;
        let same_as_prev = prev.map(|pr| pr.join(&rel)).filter(|old| {
            fs::metadata(old).is_ok_and(|m| m.len() == meta.len() && m.modified().ok() == meta.modified().ok())
        });
        if let Some(old) = same_as_prev
            && fs::hard_link(&old, &target).is_ok()
        {
            n.linked += 1;
            continue;
        }
        // fs::copy keeps the modified time on Windows, which the next backup compares against.
        fs::copy(&p, &target)?;
        n.copied += 1;
    }
    Ok(())
}

fn count_files(dir: &Path) -> usize {
    fs::read_dir(dir)
        .map(|rd| {
            rd.flatten()
                .map(|d| if d.path().is_dir() { count_files(&d.path()) } else { 1 })
                .sum()
        })
        .unwrap_or(0)
}

/// Makes one backup now. Returns the new folder's name, or None if nothing changed since the last one.
pub fn run(vault: &Path, dir: &Path) -> Result<Option<String>, String> {
    if RUNNING.swap(true, Ordering::SeqCst) {
        return Err("A backup is already running".into());
    }
    let result = run_inner(vault, dir);
    RUNNING.store(false, Ordering::SeqCst);
    if result.is_ok() {
        *LAST_RUN.lock().unwrap() = Some(SystemTime::now());
    }
    result
}

fn run_inner(vault: &Path, dir: &Path) -> Result<Option<String>, String> {
    if !vault.is_dir() {
        return Err("The vault folder is missing".into());
    }
    if dir.starts_with(vault) {
        return Err("The backup folder can't be inside the vault".into());
    }
    fs::create_dir_all(dir).map_err(|e| format!("Can't create {}: {e}", dir.display()))?;
    // Leftovers of a backup that was cut off (PC turned off, say).
    if let Ok(rd) = fs::read_dir(dir) {
        for d in rd.flatten() {
            if d.file_name().to_string_lossy().ends_with(IN_PROGRESS) {
                let _ = fs::remove_dir_all(d.path());
            }
        }
    }
    let prev = finished(dir).first().map(|n| dir.join(n));
    let mut name = stamp();
    let mut i = 2;
    while dir.join(&name).exists() {
        name = format!("{} -{i}", stamp());
        i += 1;
    }
    let work = dir.join(format!("{name}{IN_PROGRESS}"));
    fs::create_dir_all(&work).map_err(|e| e.to_string())?;
    let mut n = Counts { copied: 0, linked: 0 };
    if let Err(err) = mirror(vault, vault, &work, prev.as_deref(), &mut n) {
        let _ = fs::remove_dir_all(&work);
        return Err(format!("Backup failed: {err}"));
    }
    // Nothing new, changed or deleted: drop it rather than pile up identical backups.
    if n.copied == 0 && prev.as_deref().is_some_and(|p| count_files(p) == n.linked) {
        let _ = fs::remove_dir_all(&work);
        return Ok(None);
    }
    fs::rename(&work, dir.join(&name)).map_err(|e| e.to_string())?;
    Ok(Some(name))
}

/// Is a daily backup due? Checks the newest backup folder's time, and the last run this session.
fn due(dir: &Path) -> bool {
    if let Some(t) = *LAST_RUN.lock().unwrap()
        && t.elapsed().unwrap_or_default() < EVERY
    {
        return false;
    }
    let newest = finished(dir).first().and_then(|n| fs::metadata(dir.join(n)).ok()).and_then(|m| m.created().ok());
    newest.is_none_or(|t| t.elapsed().unwrap_or_default() >= EVERY)
}

/// Starts the daily schedule. `target` returns (vault, backup folder) when a vault is open.
pub fn start(target: impl Fn() -> Option<(PathBuf, PathBuf)> + Send + 'static) {
    // Dev runs must not add test backups to the real backup folder.
    if cfg!(debug_assertions) {
        return;
    }
    std::thread::spawn(move || {
        // Let start-up finish first.
        std::thread::sleep(Duration::from_secs(120));
        loop {
            if let Some((vault, dir)) = target()
                && due(&dir)
            {
                let _ = run(&vault, &dir);
            }
            std::thread::sleep(Duration::from_secs(15 * 60));
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn backups_link_unchanged_files_and_skip_trash() {
        let base = std::env::temp_dir().join(format!("vault-backup-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        let vault = base.join("Vault");
        let dir = base.join(FOLDER_NAME);
        fs::create_dir_all(vault.join("Inbox")).unwrap();
        fs::create_dir_all(vault.join(".vault/trash")).unwrap();
        fs::write(vault.join("Inbox/a.txt"), "hello").unwrap();
        fs::write(vault.join(".vault/trash/old.txt"), "bin").unwrap();

        let first = run(&vault, &dir).unwrap().expect("first backup");
        assert!(dir.join(&first).join("Inbox/a.txt").is_file());
        assert!(!dir.join(&first).join(".vault/trash/old.txt").exists());

        // Nothing changed: no second backup.
        assert!(run(&vault, &dir).unwrap().is_none());

        fs::write(vault.join("Inbox/b.txt"), "new").unwrap();
        let second = run(&vault, &dir).unwrap().expect("second backup");
        assert_ne!(first, second);
        assert_eq!(fs::read_to_string(dir.join(&second).join("Inbox/a.txt")).unwrap(), "hello");
        assert_eq!(finished(&dir).len(), 2);

        // Deleting the first backup leaves the second whole.
        fs::remove_dir_all(dir.join(&first)).unwrap();
        assert_eq!(fs::read_to_string(dir.join(&second).join("Inbox/a.txt")).unwrap(), "hello");
        assert!(run(&vault, &vault.join("inside")).is_err());
        let _ = fs::remove_dir_all(&base);
    }
}
