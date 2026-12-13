import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { api, errText, fileUrl, formatDate, formatSize, registerFlush, type Item } from "../api";
import { Icon, kindLabel } from "../icons";
import { RichEditor } from "./RichEditor";

const WhiteboardEditor = lazy(() => import("./Draw").then((m) => ({ default: m.WhiteboardEditor })));

const TEXT_EXT = new Set([
  ".json", ".csv", ".log", ".xml", ".yml", ".yaml", ".ini", ".js", ".ts", ".py", ".html", ".css", ".sql", ".rs", ".sh",
]);

/** Debounced autosave editor for text files (notes, messages, plain text). */
export function TextEditor({ path, onSaved, placeholder }: { path: string; onSaved: () => void; placeholder: string }) {
  const [text, setText] = useState<string | null>(null);
  const [status, setStatus] = useState<"saved" | "saving" | "dirty" | "error">("saved");
  const latest = useRef("");
  const dirty = useRef(false);
  const timer = useRef<number | undefined>(undefined);
  const onSavedRef = useRef(onSaved);
  onSavedRef.current = onSaved;

  useEffect(() => {
    api.readText(path).then((t) => {
      latest.current = t;
      setText(t);
    });
  }, [path]);

  const save = useCallback(async () => {
    window.clearTimeout(timer.current);
    if (!dirty.current) return;
    setStatus("saving");
    try {
      await api.writeText(path, latest.current);
      dirty.current = false;
      setStatus("saved");
      onSavedRef.current();
    } catch {
      setStatus("error");
    }
  }, [path]);

  // Flush pending changes when the editor closes.
  useEffect(() => {
    const unregister = registerFlush(save);
    return () => {
      unregister();
      void save();
    };
  }, [save]);

  if (text === null) return <div className="viewer-loading">Loading…</div>;

  const words = text.trim() ? text.trim().split(/\s+/).length : 0;
  return (
    <div className="editor">
      <textarea
        autoFocus
        value={text}
        placeholder={placeholder}
        spellCheck
        onChange={(e) => {
          setText(e.target.value);
          latest.current = e.target.value;
          dirty.current = true;
          setStatus("dirty");
          window.clearTimeout(timer.current);
          timer.current = window.setTimeout(save, 600);
        }}
        onKeyDown={(e) => {
          if (e.key === "s" && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            save();
          }
        }}
      />
      <div className="editor-status">
        <span>{words} words</span>
        <span className={`save-state ${status}`}>
          {status === "saved" ? "Saved" : status === "saving" ? "Saving…" : status === "error" ? "Save failed" : "Editing"}
        </span>
      </div>
    </div>
  );
}

function parseMessage(raw: string) {
  const m = raw.replace(/^﻿/, "").match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!m) return { fields: {} as Record<string, string>, body: raw };
  const fields: Record<string, string> = {};
  for (const line of m[1].split(/\r?\n/)) {
    const i = line.indexOf(":");
    if (i > 0) fields[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  return { fields, body: m[2] };
}

function MessageView({ path, onSaved }: { path: string; onSaved: () => void }) {
  const [raw, setRaw] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);

  useEffect(() => {
    if (!editing) api.readText(path).then(setRaw);
  }, [path, editing]);

  if (editing) {
    return (
      <div className="message-edit">
        <TextEditor path={path} onSaved={onSaved} placeholder="" />
        <button className="btn ghost done-btn" onClick={() => setEditing(false)}>
          Done editing
        </button>
      </div>
    );
  }
  if (raw === null) return <div className="viewer-loading">Loading…</div>;
  const { fields, body } = parseMessage(raw);
  const date = fields.date ? new Date(fields.date) : null;
  return (
    <div className="message-view">
      <div className="message-meta">
        {fields.sender && <strong>{fields.sender}</strong>}
        {fields.source && <span className="chip">{fields.source}</span>}
        {date && !isNaN(date.getTime()) && <span className="muted">{date.toLocaleString()}</span>}
      </div>
      <div className="bubble big">{body}</div>
      <button className="btn ghost" onClick={() => setEditing(true)}>
        <Icon name="edit" size={15} /> Edit
      </button>
    </div>
  );
}

function LinkView({ item, onSaved }: { item: Item; onSaved: () => void }) {
  const [url, setUrl] = useState(item.url ?? "");
  const [msg, setMsg] = useState("");
  const changed = url.trim() !== (item.url ?? "");
  return (
    <div className="link-view">
      <div className="link-hero">
        <Icon name="link" size={40} />
        <a
          href="#"
          onClick={(e) => {
            e.preventDefault();
            api.openUrl(item.url ?? "").catch((err) => setMsg(errText(err)));
          }}
        >
          {item.url}
        </a>
        <button className="btn primary" onClick={() => api.openUrl(item.url ?? "").catch((err) => setMsg(errText(err)))}>
          <Icon name="external" size={15} /> Open in browser
        </button>
      </div>
      <label className="field">
        <span>URL</span>
        <div className="inline">
          <input value={url} onChange={(e) => setUrl(e.target.value)} />
          <button
            className="btn"
            disabled={!changed}
            onClick={async () => {
              await api.updateLink(item.path, url);
              setMsg("Saved");
              onSaved();
            }}
          >
            Save
          </button>
        </div>
      </label>
      {msg && <div className="muted">{msg}</div>}
    </div>
  );
}

export function Viewer({
  item,
  vaultRoot,
  siblings,
  onNavigate,
  onClose,
  onChanged,
  onMenu,
}: {
  item: Item;
  vaultRoot: string;
  siblings: Item[];
  onNavigate: (item: Item) => void;
  onClose: () => void;
  onChanged: () => void;
  onMenu: (item: Item, x: number, y: number) => void;
}) {
  const media = siblings.filter((s) => s.kind === "photo" || s.kind === "video");
  const idx = media.findIndex((s) => s.path === item.path);
  const isMedia = item.kind === "photo" || item.kind === "video";
  const prev = isMedia && idx > 0 ? media[idx - 1] : null;
  const next = isMedia && idx >= 0 && idx < media.length - 1 ? media[idx + 1] : null;
  const [textContent, setTextContent] = useState<string | null>(null);
  const suffix = item.suffix.toLowerCase();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = e.target instanceof Element && e.target.closest("input, textarea, [contenteditable=true]");
      // Escape belongs to the whiteboard (deselect) while drawing; use the close button there.
      if (e.key === "Escape" && item.kind !== "board" && !document.querySelector(".draw-overlay")) onClose();
      else if (!typing && e.key === "ArrowLeft" && prev) onNavigate(prev);
      else if (!typing && e.key === "ArrowRight" && next) onNavigate(next);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [prev, next, onClose, onNavigate, item.kind]);

  useEffect(() => {
    setTextContent(null);
    if (item.kind === "doc" && TEXT_EXT.has(suffix) && item.size < 2_000_000) {
      api.readText(item.path).then(setTextContent).catch(() => setTextContent(null));
    }
  }, [item.path, item.kind, item.size, suffix]);

  const src = fileUrl(vaultRoot, item.path);

  let content;
  switch (item.kind) {
    case "note":
      content =
        suffix === ".note.html" ? (
          <RichEditor key={item.path} path={item.path} onSaved={onChanged} />
        ) : (
          <TextEditor key={item.path} path={item.path} onSaved={onChanged} placeholder="Start writing…" />
        );
      break;
    case "board":
      content = (
        <Suspense fallback={<div className="viewer-loading">Loading whiteboard…</div>}>
          <WhiteboardEditor key={item.path} path={item.path} onSaved={onChanged} />
        </Suspense>
      );
      break;
    case "message":
      content = <MessageView key={item.path} path={item.path} onSaved={onChanged} />;
      break;
    case "link":
      content = <LinkView key={item.path} item={item} onSaved={onChanged} />;
      break;
    case "photo":
      content = <img className="viewer-media" src={src} alt={item.title} />;
      break;
    case "video":
      content = <video className="viewer-media" src={src} controls autoPlay />;
      break;
    case "audio":
      content = (
        <div className="viewer-center">
          <Icon name="audio" size={64} />
          <audio src={src} controls autoPlay />
        </div>
      );
      break;
    default:
      if (suffix === ".pdf") content = <iframe className="viewer-pdf" src={src} title={item.title} />;
      else if (textContent !== null) content = <pre className="viewer-pre">{textContent}</pre>;
      else
        content = (
          <div className="viewer-center">
            <Icon name="doc" size={64} />
            <p className="muted">No built-in preview for {item.suffix || "this file"} yet.</p>
            <button className="btn primary" onClick={() => api.openItem(item.path)}>
              <Icon name="external" size={15} /> Open with default app
            </button>
          </div>
        );
  }

  return (
    <div className="viewer-overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`viewer ${isMedia ? "media" : ""} ${item.kind === "board" ? "board" : ""}`}>
        <header className="viewer-head">
          <span className={`kind-dot kind-${item.kind}`}>
            <Icon name={item.kind} size={14} />
          </span>
          <div className="viewer-titles">
            <h2 title={item.name}>{item.title}</h2>
            <span className="muted">
              {kindLabel[item.kind]} · {formatDate(item.modified)}
              {item.kind !== "link" && item.kind !== "board" && ` · ${formatSize(item.size)}`}
              {isMedia && media.length > 1 && ` · ${idx + 1} of ${media.length}`}
            </span>
          </div>
          <div className="viewer-actions">
            <button className="icon-btn desk-only" title="Open with default app" onClick={() => api.openItem(item.path)}>
              <Icon name="external" />
            </button>
            <button className="icon-btn desk-only" title="Show in File Explorer" onClick={() => api.revealItem(item.path)}>
              <Icon name="reveal" />
            </button>
            <button
              className="icon-btn"
              title="More"
              onClick={(e) => onMenu(item, e.clientX, e.clientY)}
            >
              <Icon name="more" />
            </button>
            <button className="icon-btn" title="Close (Esc)" onClick={onClose}>
              <Icon name="close" />
            </button>
          </div>
        </header>
        <div className="viewer-body">
          {prev && (
            <button className="nav-btn left" onClick={() => onNavigate(prev)} aria-label="Previous">
              <Icon name="left" size={26} />
            </button>
          )}
          {content}
          {next && (
            <button className="nav-btn right" onClick={() => onNavigate(next)} aria-label="Next">
              <Icon name="right" size={26} />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
