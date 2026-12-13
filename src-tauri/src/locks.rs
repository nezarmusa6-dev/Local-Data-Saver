//! Delete protection. Locked paths live in `<vault>/.vault/locks.json` (vault-relative, '/' separated),
//! so they travel with the vault. A locked folder also protects everything inside it, and a folder that
//! contains anything locked cannot be deleted either. Locks follow items through renames and moves.

use std::collections::BTreeSet;
use std::fs;
use std::path::Path;

const LOCKS_FILE: &str = "locks.json";

#[derive(Default, Clone)]
pub struct Locks {
    set: BTreeSet<String>,
}

fn is_inside(path: &str, folder: &str) -> bool {
    path.len() > folder.len() && path.starts_with(folder) && path.as_bytes()[folder.len()] == b'/'
}

impl Locks {
    /// Loads the vault's locks, dropping entries whose files no longer exist.
    pub fn load(root: &Path, system_dir: &str) -> Self {
        let file = root.join(system_dir).join(LOCKS_FILE);
        let set: BTreeSet<String> = fs::read_to_string(file)
            .ok()
            .and_then(|s| serde_json::from_str::<Vec<String>>(&s).ok())
            .unwrap_or_default()
            .into_iter()
            .filter(|p| !p.is_empty() && root.join(p).exists())
            .collect();
        Locks { set }
    }

    pub fn save(&self, root: &Path, system_dir: &str) -> Result<(), String> {
        let dir = root.join(system_dir);
        fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let json = serde_json::to_string_pretty(&self.set.iter().collect::<Vec<_>>()).map_err(|e| e.to_string())?;
        fs::write(dir.join(LOCKS_FILE), json).map_err(|e| e.to_string())
    }

    pub fn is_locked(&self, path: &str) -> bool {
        self.set.contains(path)
    }

    /// The nearest locked folder that contains `path`, if any.
    pub fn locked_ancestor(&self, path: &str) -> Option<&str> {
        self.set
            .iter()
            .filter(|l| is_inside(path, l))
            .max_by_key(|l| l.len())
            .map(String::as_str)
    }

    /// Why `path` can't be deleted: itself locked, inside a locked folder, or containing a locked item.
    pub fn delete_blocker(&self, path: &str) -> Option<String> {
        if self.is_locked(path) {
            return Some("it is locked".into());
        }
        if let Some(a) = self.locked_ancestor(path) {
            return Some(format!("it is inside the locked folder “{a}”"));
        }
        self.set
            .iter()
            .find(|l| is_inside(l, path))
            .map(|l| format!("it contains the locked item “{l}”"))
    }

    pub fn set_locked(&mut self, path: &str, locked: bool) {
        if locked {
            self.set.insert(path.to_string());
        } else {
            self.set.remove(path);
        }
    }

    /// Rewrites locks after `old` (and everything inside it) moved to `new`. Returns true if anything changed.
    pub fn remap(&mut self, old: &str, new: &str) -> bool {
        let moved: Vec<String> = self
            .set
            .iter()
            .filter(|l| *l == old || is_inside(l, old))
            .cloned()
            .collect();
        for l in &moved {
            self.set.remove(l);
            self.set.insert(format!("{new}{}", &l[old.len()..]));
        }
        !moved.is_empty()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn locks(paths: &[&str]) -> Locks {
        Locks { set: paths.iter().map(|s| s.to_string()).collect() }
    }

    #[test]
    fn delete_rules() {
        let l = locks(&["Work", "Trips/2025/passport.pdf"]);
        assert!(l.delete_blocker("Work").is_some());
        assert!(l.delete_blocker("Work/notes.md").is_some()); // inside a locked folder
        assert!(l.delete_blocker("Trips").is_some()); // contains a locked file
        assert!(l.delete_blocker("Trips/2025").is_some());
        assert!(l.delete_blocker("Trips/2024").is_none());
        assert!(l.delete_blocker("Workshop").is_none()); // prefix but not inside
        assert_eq!(l.locked_ancestor("Work/a/b.md"), Some("Work"));
    }

    #[test]
    fn locks_follow_moves() {
        let mut l = locks(&["Trips/2025/passport.pdf", "Trips", "Other"]);
        assert!(l.remap("Trips", "Archive/Trips"));
        assert!(l.is_locked("Archive/Trips"));
        assert!(l.is_locked("Archive/Trips/2025/passport.pdf"));
        assert!(l.is_locked("Other"));
        assert!(!l.is_locked("Trips"));
        assert!(!l.remap("Nothing", "X"));
    }
}
