//! Note history: earlier versions of each rich note, kept in `<vault>/.vault/history/<id>/`.
//!
//! Notes save themselves while you type, so keeping every save would be noise. Instead, before a
//! save overwrites a note, its old content is kept if the newest kept version is more than
//! `GAP_MS` old: you get one version per editing session. Each folder holds `path.txt` (the
//! note's vault path, so history can follow renames and moves) and `<unix ms>.html` files.

use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};

const HISTORY_DIR: &str = "history";
const PATH_FILE: &str = "path.txt";
const GAP_MS: u64 = 10 * 60 * 1000;
const KEEP: usize = 60;

#[derive(Serialize)]
pub struct Version {
    /// When this version was kept (unix ms); also its id.
    pub id: u64,
    pub size: u64,
}

/// Stable folder name for a note path (FNV-1a), so long paths never hit Windows' path limit.
fn key(rel: &str) -> String {
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    for b in rel.to_lowercase().bytes() {
        h ^= b as u64;
        h = h.wrapping_mul(0x0100_0000_01b3);
    }
    format!("{h:016x}")
}

fn base(root: &Path, system_dir: &str) -> PathBuf {
    root.join(system_dir).join(HISTORY_DIR)
}

fn dir(root: &Path, system_dir: &str, rel: &str) -> PathBuf {
    base(root, system_dir).join(key(rel))
}

pub fn list(root: &Path, system_dir: &str, rel: &str) -> Vec<Version> {
    let mut out: Vec<Version> = fs::read_dir(dir(root, system_dir, rel))
        .map(|rd| {
            rd.flatten()
                .filter_map(|d| {
                    let name = d.file_name().to_string_lossy().to_string();
                    let id = name.strip_suffix(".html")?.parse().ok()?;
                    Some(Version { id, size: d.metadata().map(|m| m.len()).unwrap_or(0) })
                })
                .collect()
        })
        .unwrap_or_default();
    out.sort_by_key(|v| std::cmp::Reverse(v.id));
    out
}

pub fn read(root: &Path, system_dir: &str, rel: &str, id: u64) -> Result<String, String> {
    fs::read_to_string(dir(root, system_dir, rel).join(format!("{id}.html"))).map_err(|_| "That version no longer exists".into())
}

/// Keeps `old` (the content about to be overwritten) as a version, unless one was kept recently.
/// `force` always keeps it (used before a restore, so the restore can be undone).
pub fn keep(root: &Path, system_dir: &str, rel: &str, old: &str, now: u64, force: bool) -> Result<(), String> {
    let strip = |s: &str| s.trim_start_matches("<meta charset=\"utf-8\">").trim().to_string();
    if strip(old).is_empty() {
        return Ok(());
    }
    let versions = list(root, system_dir, rel);
    if let Some(newest) = versions.first() {
        if !force && now.saturating_sub(newest.id) < GAP_MS {
            return Ok(());
        }
        if read(root, system_dir, rel, newest.id).is_ok_and(|v| strip(&v) == strip(old)) {
            return Ok(());
        }
    }
    let d = dir(root, system_dir, rel);
    fs::create_dir_all(&d).map_err(|e| e.to_string())?;
    fs::write(d.join(PATH_FILE), rel).map_err(|e| e.to_string())?;
    fs::write(d.join(format!("{now}.html")), old).map_err(|e| e.to_string())?;
    for v in versions.iter().skip(KEEP - 1) {
        let _ = fs::remove_file(d.join(format!("{}.html", v.id)));
    }
    Ok(())
}

/// After a rename or move (of the note or a folder above it), moves the history along.
pub fn follow(root: &Path, system_dir: &str, old: &str, new: &str) {
    let Ok(rd) = fs::read_dir(base(root, system_dir)) else { return };
    for d in rd.flatten() {
        let Ok(path) = fs::read_to_string(d.path().join(PATH_FILE)) else { continue };
        let moved = if path == old {
            new.to_string()
        } else if let Some(rest) = path.strip_prefix(old).filter(|r| r.starts_with('/')) {
            format!("{new}{rest}")
        } else {
            continue;
        };
        let target = dir(root, system_dir, &moved);
        if target.exists() || fs::rename(d.path(), &target).is_err() {
            continue;
        }
        let _ = fs::write(target.join(PATH_FILE), moved);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_one_version_per_session_and_follows_renames() {
        let root = std::env::temp_dir().join(format!("vault-history-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let t0 = 1_000_000_000;
        keep(&root, ".vault", "A/n.note.html", "first", t0, false).unwrap();
        keep(&root, ".vault", "A/n.note.html", "second", t0 + 1000, false).unwrap();
        assert_eq!(list(&root, ".vault", "A/n.note.html").len(), 1);
        keep(&root, ".vault", "A/n.note.html", "third", t0 + GAP_MS + 1, false).unwrap();
        assert_eq!(list(&root, ".vault", "A/n.note.html").len(), 2);

        follow(&root, ".vault", "A", "B");
        let v = list(&root, ".vault", "B/n.note.html");
        assert_eq!(v.len(), 2);
        assert_eq!(read(&root, ".vault", "B/n.note.html", v[0].id).unwrap(), "third");
        let _ = fs::remove_dir_all(&root);
    }
}
