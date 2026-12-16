//! Folder logos: `<vault>/.vault/folder-icons.json` maps a folder's vault path to its logo:
//! `emoji:🍳` or `img:<vault path of a picture>` (pictures are copied into the vault first, so the
//! logo keeps working if the original is moved or deleted). Logos follow renames and moves.

use std::collections::BTreeMap;
use std::fs;
use std::path::Path;

const FILE: &str = "folder-icons.json";

pub fn load(root: &Path, system_dir: &str) -> BTreeMap<String, String> {
    let map: BTreeMap<String, String> = fs::read_to_string(root.join(system_dir).join(FILE))
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default();
    map.into_iter().filter(|(p, _)| root.join(p).is_dir()).collect()
}

fn save(root: &Path, system_dir: &str, map: &BTreeMap<String, String>) -> Result<(), String> {
    let dir = root.join(system_dir);
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let json = serde_json::to_string_pretty(map).map_err(|e| e.to_string())?;
    fs::write(dir.join(FILE), json).map_err(|e| e.to_string())
}

/// Checks a logo value: a short emoji, or a picture inside the vault.
pub fn valid(root: &Path, icon: &str) -> Result<(), String> {
    if let Some(e) = icon.strip_prefix("emoji:") {
        if e.is_empty() || e.chars().count() > 12 {
            return Err("Pick one emoji".into());
        }
        return Ok(());
    }
    if let Some(p) = icon.strip_prefix("img:") {
        let lower = p.to_lowercase();
        let picture = [".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg", ".bmp", ".ico", ".avif"].iter().any(|x| lower.ends_with(x));
        if !picture {
            return Err("Choose a picture (PNG, JPG, SVG, …)".into());
        }
        if p.split('/').any(|c| c == ".." || c.is_empty()) || !root.join(p).is_file() {
            return Err("That picture isn't in the vault".into());
        }
        return Ok(());
    }
    Err("Unknown logo".into())
}

pub fn set(root: &Path, system_dir: &str, path: &str, icon: Option<String>) -> Result<(), String> {
    let mut map = load(root, system_dir);
    match icon {
        Some(i) => {
            valid(root, &i)?;
            map.insert(path.to_string(), i);
        }
        None => {
            map.remove(path);
        }
    }
    save(root, system_dir, &map)
}

/// After a rename or move, carries logos over (for the folder and any folder inside it).
pub fn follow(root: &Path, system_dir: &str, old: &str, new: &str) {
    let map = load_raw(root, system_dir);
    let mut changed = false;
    let moved: BTreeMap<String, String> = map
        .into_iter()
        .map(|(p, i)| {
            if p == old {
                changed = true;
                (new.to_string(), i)
            } else if let Some(rest) = p.strip_prefix(old).filter(|r| r.starts_with('/')) {
                changed = true;
                (format!("{new}{rest}"), i)
            } else {
                (p, i)
            }
        })
        .collect();
    if changed {
        let _ = save(root, system_dir, &moved);
    }
}

fn load_raw(root: &Path, system_dir: &str) -> BTreeMap<String, String> {
    fs::read_to_string(root.join(system_dir).join(FILE))
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn logos_validate_and_follow_moves() {
        let root = std::env::temp_dir().join(format!("vault-icons-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(root.join("A/Sub")).unwrap();
        fs::create_dir_all(root.join(".vault/attachments/1")).unwrap();
        fs::write(root.join(".vault/attachments/1/logo.png"), "x").unwrap();
        set(&root, ".vault", "A", Some("emoji:🍳".into())).unwrap();
        set(&root, ".vault", "A/Sub", Some("img:.vault/attachments/1/logo.png".into())).unwrap();
        assert!(set(&root, ".vault", "A", Some("img:../secret.png".into())).is_err());
        assert!(set(&root, ".vault", "A", Some("img:.vault/attachments/1/missing.png".into())).is_err());

        fs::rename(root.join("A"), root.join("B")).unwrap();
        follow(&root, ".vault", "A", "B");
        let m = load(&root, ".vault");
        assert_eq!(m.get("B").map(String::as_str), Some("emoji:🍳"));
        assert!(m.contains_key("B/Sub"));
        let _ = fs::remove_dir_all(&root);
    }
}
