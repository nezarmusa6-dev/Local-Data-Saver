//! "Copy everything" for notes (Windows): one clipboard entry carrying the note in three forms,
//! so whatever app it is pasted into takes the form it understands:
//! - the files (attachments, plus pictures saved out as files), for Explorer, WhatsApp, Telegram, email…;
//! - the formatted note as HTML, for Word, Outlook or another Vault note;
//! - plain text, for everything else.

use serde::Deserialize;
use std::fs;
use std::path::PathBuf;

#[derive(Deserialize)]
pub struct CopyImage {
    /// Name to give the picture file (without extension).
    pub name: String,
    /// A `data:image/...;base64,` URL, as stored in the note.
    pub data: String,
}

/// Folder that holds pictures saved out for the last copy; emptied on every copy.
fn picture_dir() -> PathBuf {
    std::env::temp_dir().join("vault-copy")
}

/// Saves the note's pictures as files so they can be pasted as files too.
fn save_pictures(images: &[CopyImage]) -> Result<Vec<PathBuf>, String> {
    use base64::Engine;
    let dir = picture_dir();
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let mut out = vec![];
    for (i, img) in images.iter().enumerate() {
        let Some((head, b64)) = img.data.split_once(',') else { continue };
        let Some(mime) = head.strip_prefix("data:").and_then(|h| h.strip_suffix(";base64")) else { continue };
        let ext = match mime {
            "image/jpeg" => "jpg",
            "image/gif" => "gif",
            "image/webp" => "webp",
            "image/svg+xml" => "svg",
            _ => "png",
        };
        let Ok(bytes) = base64::engine::general_purpose::STANDARD.decode(b64.trim()) else { continue };
        let p = dir.join(format!("{} {}.{ext}", clean_name(&img.name), i + 1));
        fs::write(&p, bytes).map_err(|e| e.to_string())?;
        out.push(p);
    }
    Ok(out)
}

/// Keeps a picture's name safe to use as a file name.
fn clean_name(name: &str) -> String {
    let base: String = name
        .chars()
        .map(|c| if c.is_control() || r#"<>:"/\|?*"#.contains(c) { ' ' } else { c })
        .collect();
    let base = base.trim().trim_end_matches('.');
    let base: String = base.chars().take(60).collect();
    if base.is_empty() { "Picture".into() } else { base }
}

pub fn copy_everything(text: &str, html: &str, files: &[PathBuf], images: &[CopyImage]) -> Result<usize, String> {
    use clipboard_win::{formats, options::NoClear, raw, Clipboard, Setter};
    let mut list: Vec<String> = files.iter().filter(|p| p.is_file()).map(|p| p.to_string_lossy().into_owned()).collect();
    list.extend(save_pictures(images)?.iter().map(|p| p.to_string_lossy().into_owned()));

    let _open = Clipboard::new_attempts(10).map_err(|e| format!("The clipboard is busy: {e}"))?;
    raw::empty().map_err(|e| e.to_string())?;
    raw::set_string_with(text, NoClear).map_err(|e| e.to_string())?;
    if let Some(fmt) = formats::Html::new() {
        fmt.write_clipboard(&html).map_err(|e| e.to_string())?;
    }
    if !list.is_empty() {
        formats::FileList.write_clipboard(list.as_slice()).map_err(|e| e.to_string())?;
    }
    Ok(list.len())
}

#[cfg(test)]
mod tests {
    use super::clean_name;

    #[test]
    fn picture_names() {
        assert_eq!(clean_name("a/b:c"), "a b c");
        assert_eq!(clean_name("  "), "Picture");
        assert_eq!(clean_name("photo."), "photo");
    }
}
