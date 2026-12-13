//! Custom folder order, set by dragging folders in the sidebar. Stored in `<vault>/.vault/order.json` as
//! { "<parent path>": ["child name", ...] } ("" = top level). Folders missing from a list keep A–Z order
//! after the ordered ones, so new folders simply appear at the end of a custom-ordered list.

use std::collections::BTreeMap;
use std::fs;
use std::path::Path;

const ORDER_FILE: &str = "order.json";

#[derive(Default, Clone)]
pub struct Order {
    map: BTreeMap<String, Vec<String>>,
}

fn is_inside(path: &str, folder: &str) -> bool {
    path.len() > folder.len() && path.starts_with(folder) && path.as_bytes()[folder.len()] == b'/'
}

impl Order {
    pub fn load(root: &Path, system_dir: &str) -> Self {
        let map = fs::read_to_string(root.join(system_dir).join(ORDER_FILE))
            .ok()
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_default();
        Order { map }
    }

    pub fn save(&self, root: &Path, system_dir: &str) -> Result<(), String> {
        let dir = root.join(system_dir);
        fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let json = serde_json::to_string_pretty(&self.map).map_err(|e| e.to_string())?;
        fs::write(dir.join(ORDER_FILE), json).map_err(|e| e.to_string())
    }

    /// Sort key for a child folder: custom position first, then case-insensitive name.
    pub fn key(&self, parent: &str, name: &str) -> (usize, String) {
        let pos = self
            .map
            .get(parent)
            .and_then(|list| list.iter().position(|n| n == name))
            .unwrap_or(usize::MAX);
        (pos, name.to_lowercase())
    }

    pub fn set(&mut self, parent: &str, names: Vec<String>) {
        if names.is_empty() {
            self.map.remove(parent);
        } else {
            self.map.insert(parent.to_string(), names);
        }
    }

    /// A folder was renamed in place: keep its position under the new name.
    pub fn rename_child(&mut self, parent: &str, old: &str, new: &str) -> bool {
        match self.map.get_mut(parent).and_then(|l| l.iter_mut().find(|n| *n == old)) {
            Some(slot) => {
                *slot = new.to_string();
                true
            }
            None => false,
        }
    }

    /// A folder moved or was renamed: its own (and its subfolders') orders follow it.
    pub fn remap(&mut self, old: &str, new: &str) -> bool {
        let keys: Vec<String> = self.map.keys().filter(|k| *k == old || is_inside(k, old)).cloned().collect();
        for k in &keys {
            if let Some(v) = self.map.remove(k) {
                self.map.insert(format!("{new}{}", &k[old.len()..]), v);
            }
        }
        !keys.is_empty()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn custom_then_alphabetical() {
        let mut o = Order::default();
        o.set("", vec!["Work".into(), "Inbox".into()]);
        let mut names = vec!["apple", "Inbox", "Work", "Zed"];
        names.sort_by_key(|n| o.key("", n));
        assert_eq!(names, ["Work", "Inbox", "apple", "Zed"]);
    }

    #[test]
    fn follows_renames_and_moves() {
        let mut o = Order::default();
        o.set("", vec!["A".into(), "B".into()]);
        o.set("B", vec!["y".into(), "x".into()]);
        o.set("B/y", vec!["z".into()]);
        assert!(o.rename_child("", "B", "Bee"));
        assert!(o.remap("B", "Bee"));
        assert_eq!(o.key("", "Bee").0, 1);
        assert_eq!(o.key("Bee", "y").0, 0);
        assert_eq!(o.key("Bee/y", "z").0, 0);
    }
}
