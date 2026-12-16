//! Search inside files (Windows): text from PDFs, Word/PowerPoint/Excel files, and words in
//! pictures and screenshots (read by Windows' built-in, offline OCR).
//!
//! A background thread keeps `<vault>/.vault/textindex.json` up to date: one entry per file, with the
//! size and modified time it was read at, so a file is read again only after it changes.
//! Reading happens in a short-lived copy of this program (`--extract <file>`): a broken file can
//! crash or hang that copy, never Vault itself.

use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, UNIX_EPOCH};

const INDEX_FILE: &str = "textindex.json";
pub const EXTRACT_ARG: &str = "--extract";
/// Text kept per file, so a huge PDF can't bloat the index.
const MAX_TEXT: usize = 200_000;
/// Files bigger than this are skipped.
const MAX_FILE: u64 = 200 * 1024 * 1024;
const EXTRACT_TIMEOUT: Duration = Duration::from_secs(90);

#[derive(Serialize, Deserialize, Clone)]
struct Entry {
    size: u64,
    modified: u64,
    text: String,
}

/// File types this module can read.
pub fn readable(name: &str) -> bool {
    matches!(ext(name).as_str(), "pdf" | "docx" | "pptx" | "xlsx" | "odt" | "png" | "jpg" | "jpeg" | "bmp" | "gif" | "tif" | "tiff" | "webp")
}

fn ext(name: &str) -> String {
    name.rsplit_once('.').map(|(_, e)| e.to_lowercase()).unwrap_or_default()
}

fn index_path(root: &Path, system_dir: &str) -> PathBuf {
    root.join(system_dir).join(INDEX_FILE)
}

fn modified_ms(meta: &fs::Metadata) -> u64 {
    meta.modified()
        .ok()
        .and_then(|m| m.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// The index in memory, shared by the background reader and search.
#[derive(Default, Clone)]
pub struct TextIndex {
    inner: Arc<Mutex<Inner>>,
    kick: Arc<AtomicBool>,
}

#[derive(Default)]
struct Inner {
    root: Option<PathBuf>,
    entries: HashMap<String, Entry>,
    /// Files still waiting to be read; shown in the search bar.
    pending: usize,
}

impl TextIndex {
    /// Switches to a vault: loads its index and starts reading new or changed files.
    pub fn open(&self, root: &Path, system_dir: &str) {
        let entries = fs::read_to_string(index_path(root, system_dir))
            .ok()
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_default();
        let mut g = self.inner.lock().unwrap();
        g.root = Some(root.to_path_buf());
        g.entries = entries;
        self.kick();
    }

    /// Asks the reader to look for new files now (after an import, say).
    pub fn kick(&self) {
        self.kick.store(true, Ordering::Relaxed);
    }

    /// Text found inside a file, if it has been read and hasn't changed since.
    pub fn text(&self, rel: &str, size: u64, modified: u64) -> Option<String> {
        let g = self.inner.lock().unwrap();
        g.entries
            .get(rel)
            .filter(|e| e.size == size && e.modified == modified && !e.text.is_empty())
            .map(|e| e.text.clone())
    }

    pub fn pending(&self) -> usize {
        self.inner.lock().unwrap().pending
    }

    /// Starts the background reader (once per run).
    pub fn start(&self, system_dir: &'static str, walk: fn(&Path) -> Vec<PathBuf>) {
        let me = self.clone();
        std::thread::spawn(move || {
            loop {
                me.pass(system_dir, walk);
                // Look again every few minutes, or sooner when asked.
                for _ in 0..180 {
                    if me.kick.swap(false, Ordering::Relaxed) {
                        break;
                    }
                    std::thread::sleep(Duration::from_secs(1));
                }
            }
        });
    }

    fn pass(&self, system_dir: &str, walk: fn(&Path) -> Vec<PathBuf>) {
        let Some(root) = self.inner.lock().unwrap().root.clone() else { return };
        let files: Vec<(String, PathBuf, u64, u64)> = walk(&root)
            .into_iter()
            .filter(|p| p.file_name().is_some_and(|n| readable(&n.to_string_lossy())))
            .filter_map(|p| {
                let meta = fs::metadata(&p).ok()?;
                (meta.is_file() && meta.len() <= MAX_FILE).then(|| {
                    let rel = p.strip_prefix(&root).ok()?.to_string_lossy().replace('\\', "/");
                    Some((rel, p.clone(), meta.len(), modified_ms(&meta)))
                })?
            })
            .collect();

        let todo: Vec<_> = {
            let mut g = self.inner.lock().unwrap();
            // Forget files that are gone.
            let live: std::collections::HashSet<&str> = files.iter().map(|f| f.0.as_str()).collect();
            let before = g.entries.len();
            g.entries.retain(|k, _| live.contains(k.as_str()));
            let removed = before != g.entries.len();
            let todo: Vec<_> = files
                .into_iter()
                .filter(|(rel, _, size, m)| !g.entries.get(rel).is_some_and(|e| e.size == *size && e.modified == *m))
                .collect();
            g.pending = todo.len();
            if removed && todo.is_empty() {
                drop(g);
                self.save(&root, system_dir);
            }
            todo
        };

        let mut last_save = Instant::now();
        for (rel, abs, size, modified) in todo {
            // The vault was switched meanwhile: stop, the next pass handles the new one.
            if self.inner.lock().unwrap().root.as_deref() != Some(root.as_path()) {
                return;
            }
            let text = extract_in_child(&abs).unwrap_or_default();
            {
                let mut g = self.inner.lock().unwrap();
                g.entries.insert(rel, Entry { size, modified, text });
                g.pending = g.pending.saturating_sub(1);
            }
            if last_save.elapsed() > Duration::from_secs(20) {
                self.save(&root, system_dir);
                last_save = Instant::now();
            }
        }
        self.save(&root, system_dir);
    }

    fn save(&self, root: &Path, system_dir: &str) {
        let json = {
            let g = self.inner.lock().unwrap();
            if g.root.as_deref() != Some(root) {
                return;
            }
            serde_json::to_string(&g.entries).unwrap_or_default()
        };
        let p = index_path(root, system_dir);
        let tmp = p.with_extension("json.tmp");
        if fs::write(&tmp, json).is_ok() {
            let _ = fs::rename(&tmp, &p);
        }
    }
}

/// Runs `vault-app --extract <file>` and returns what it printed, or None if it failed or took too long.
fn extract_in_child(file: &Path) -> Option<String> {
    use std::os::windows::process::CommandExt;
    use std::process::{Command, Stdio};
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    const BELOW_NORMAL_PRIORITY: u32 = 0x0000_4000;
    let exe = std::env::current_exe().ok()?;
    let mut child = Command::new(exe)
        .arg(EXTRACT_ARG)
        .arg(file)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .creation_flags(CREATE_NO_WINDOW | BELOW_NORMAL_PRIORITY)
        .spawn()
        .ok()?;
    let mut out = child.stdout.take()?;
    let reader = std::thread::spawn(move || {
        let mut buf = Vec::new();
        let _ = out.read_to_end(&mut buf);
        buf
    });
    let start = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(_)) => break,
            Ok(None) if start.elapsed() < EXTRACT_TIMEOUT => std::thread::sleep(Duration::from_millis(100)),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return None;
            }
        }
    }
    let bytes = reader.join().ok()?;
    Some(String::from_utf8_lossy(&bytes).into_owned())
}

/// Entry point of the `--extract` child: prints the file's text. Returns true if this run was one.
pub fn run_extract_cli() -> bool {
    let mut args = std::env::args().skip(1);
    if args.next().as_deref() != Some(EXTRACT_ARG) {
        return false;
    }
    if let Some(path) = args.next() {
        let text = extract(Path::new(&path)).unwrap_or_default();
        use std::io::Write;
        let _ = std::io::stdout().write_all(tidy(&text).as_bytes());
    }
    true
}

fn extract(path: &Path) -> Option<String> {
    let name = path.file_name()?.to_string_lossy().to_string();
    match ext(&name).as_str() {
        "pdf" => pdf_extract::extract_text(path).ok(),
        "docx" => office_text(path, |n| n == "word/document.xml"),
        "pptx" => office_text(path, |n| n.starts_with("ppt/slides/slide") && n.ends_with(".xml")),
        "xlsx" => office_text(path, |n| n == "xl/sharedStrings.xml"),
        "odt" => office_text(path, |n| n == "content.xml"),
        _ => ocr(path).ok(),
    }
}

/// Collapses runs of blank space and caps the length.
fn tidy(s: &str) -> String {
    let mut out = String::new();
    for line in s.lines() {
        let line = line.split_whitespace().collect::<Vec<_>>().join(" ");
        if !line.is_empty() {
            out.push_str(&line);
            out.push('\n');
        }
        if out.len() > MAX_TEXT {
            break;
        }
    }
    let mut end = out.len().min(MAX_TEXT);
    while !out.is_char_boundary(end) {
        end -= 1;
    }
    out.truncate(end);
    out
}

/// Text of the matching XML parts inside an Office (zip) file.
fn office_text(path: &Path, wanted: impl Fn(&str) -> bool) -> Option<String> {
    let mut zip = zip::ZipArchive::new(fs::File::open(path).ok()?).ok()?;
    let mut names: Vec<String> = zip.file_names().filter(|n| wanted(n)).map(String::from).collect();
    names.sort_by_key(|n| (n.len(), n.clone()));
    let mut out = String::new();
    for n in names {
        let mut xml = String::new();
        zip.by_name(&n).ok()?.take(50 * 1024 * 1024).read_to_string(&mut xml).ok()?;
        out.push_str(&xml_text(&xml));
        out.push('\n');
    }
    Some(out)
}

/// Strips XML tags, turning paragraph and cell ends into line breaks.
fn xml_text(xml: &str) -> String {
    let mut out = String::with_capacity(xml.len() / 4);
    let mut rest = xml;
    while let Some(i) = rest.find('<') {
        out.push_str(&decode(&rest[..i]));
        let Some(j) = rest[i..].find('>') else { break };
        let tag = &rest[i + 1..i + j];
        if matches!(tag, "/w:p" | "/a:p" | "/si" | "/text:p" | "/text:h" | "w:br/" | "w:tab/") {
            out.push(if tag == "w:tab/" { ' ' } else { '\n' });
        }
        rest = &rest[i + j + 1..];
    }
    out
}

fn decode(s: &str) -> String {
    if !s.contains('&') {
        return s.to_string();
    }
    s.replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"").replace("&apos;", "'").replace("&amp;", "&")
}

/// Reads the words in a picture with Windows' OCR, in the languages set up on this PC.
fn ocr(path: &Path) -> windows::core::Result<String> {
    use windows::core::HSTRING;
    use windows::Graphics::Imaging::{
        BitmapAlphaMode, BitmapDecoder, BitmapPixelFormat, BitmapTransform, ColorManagementMode, ExifOrientationMode,
    };
    use windows::Media::Ocr::OcrEngine;
    use windows::Storage::{FileAccessMode, StorageFile};
    use windows::Win32::System::WinRT::{RoInitialize, RO_INIT_MULTITHREADED};

    unsafe { RoInitialize(RO_INIT_MULTITHREADED)? };
    let abs = fs::canonicalize(path).map_err(|_| windows::core::Error::empty())?;
    let abs = abs.to_string_lossy().trim_start_matches(r"\\?\").to_string();
    let file = StorageFile::GetFileFromPathAsync(&HSTRING::from(abs))?.join()?;
    let stream = file.OpenAsync(FileAccessMode::Read)?.join()?;
    let decoder = BitmapDecoder::CreateAsync(&stream)?.join()?;

    // OCR refuses pictures past a size limit: shrink those to fit.
    let (w, h) = (decoder.PixelWidth()?, decoder.PixelHeight()?);
    let max = OcrEngine::MaxImageDimension()?;
    let transform = BitmapTransform::new()?;
    if w > max || h > max {
        let scale = max as f64 / w.max(h) as f64;
        transform.SetScaledWidth(((w as f64 * scale) as u32).max(1))?;
        transform.SetScaledHeight(((h as f64 * scale) as u32).max(1))?;
    }
    let bitmap = decoder
        .GetSoftwareBitmapTransformedAsync(
            BitmapPixelFormat::Bgra8,
            BitmapAlphaMode::Premultiplied,
            &transform,
            ExifOrientationMode::RespectExifOrientation,
            ColorManagementMode::DoNotColorManage,
        )?
        .join()?;
    let engine = OcrEngine::TryCreateFromUserProfileLanguages()?;
    let result = engine.RecognizeAsync(&bitmap)?.join()?;
    let mut out = String::new();
    for line in result.Lines()? {
        out.push_str(&line.Text()?.to_string_lossy());
        out.push('\n');
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn office_xml_to_text() {
        let xml = r#"<w:document><w:body><w:p><w:r><w:t>Hello &amp; welcome</w:t></w:r></w:p><w:p><w:r><w:t>Line two</w:t></w:r></w:p></w:body></w:document>"#;
        assert_eq!(tidy(&xml_text(xml)), "Hello & welcome\nLine two\n");
    }

    #[test]
    fn knows_what_it_can_read() {
        assert!(readable("Scan.PDF"));
        assert!(readable("shot.png"));
        assert!(!readable("movie.mp4"));
        assert!(!readable("note.note.html"));
    }
}
