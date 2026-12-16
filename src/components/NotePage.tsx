import { lazy, Suspense, useEffect, useState } from "react";
import { IS_MOBILE } from "../platform";
import { HistoryPanel, ReminderPanel } from "./NoteExtras";
import { api, errText, formatDate, parentOf, type Item } from "../api";
import { Icon } from "../icons";
import { RichEditor } from "./RichEditor";
import { KindBadge } from "./TypeIcon";
import { TextEditor } from "./Viewer";

const WhiteboardEditor = lazy(() => import("./Draw").then((m) => ({ default: m.WhiteboardEditor })));

/** Notes and whiteboards open as full pages in the main area (Notion-style), not as pop-ups. */
export function NotePage({
  item,
  onBack,
  onForward,
  canBack,
  canForward,
  onGoFolder,
  onRename,
  onChanged,
  onMenu,
  notify,
}: {
  item: Item;
  onBack: () => void;
  onForward: () => void;
  canBack: boolean;
  canForward: boolean;
  onGoFolder: (path: string) => void;
  onRename: (title: string) => Promise<void>;
  onChanged: () => void;
  onMenu: (item: Item, x: number, y: number) => void;
  notify?: (msg: string, error?: boolean) => void;
}) {
  const [panel, setPanel] = useState<"history" | "remind" | null>(null);
  // Bumped after a restore, so the editor reloads the note from disk.
  const [reload, setReload] = useState(0);
  const [title, setTitle] = useState(item.title);
  const [error, setError] = useState("");
  useEffect(() => setTitle(item.title), [item.path, item.title]);

  const commit = async () => {
    const t = title.trim();
    if (!t || t === item.title) return setTitle(item.title);
    try {
      setError("");
      await onRename(t);
    } catch (err) {
      setError(errText(err));
      setTitle(item.title);
    }
  };

  const folder = parentOf(item.path);
  const crumbs = folder ? folder.split("/") : [];
  const isBoard = item.kind === "board";
  const isRich = item.suffix.toLowerCase() === ".note.html";

  const titleInput = (
    <input
      className={isBoard ? "page-title-inline" : "page-title"}
      value={title}
      placeholder="Untitled"
      spellCheck={false}
      onChange={(e) => setTitle(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          (e.target as HTMLInputElement).blur();
          if (!isBoard) window.setTimeout(() => document.querySelector<HTMLElement>(".page .tiptap")?.focus(), 0);
        } else if (e.key === "Escape") {
          setTitle(item.title);
          (e.target as HTMLInputElement).blur();
        }
      }}
    />
  );

  const header = (
    <div className="page-header">
      <KindBadge kind={item.kind} size={46} />
      {titleInput}
      <div className="page-meta">
        <span>Edited {formatDate(item.modified)}</span>
        {error && <span className="form-error">{error}</span>}
      </div>
    </div>
  );

  return (
    <div className={`page ${isBoard ? "page-board" : ""}`}>
      <header className="page-bar">
        <div className="nav-btns">
          <button className="icon-btn" onClick={onBack} disabled={!canBack} title="Back (Alt+←)">
            <Icon name="left" />
          </button>
          <button className="icon-btn desk-only" onClick={onForward} disabled={!canForward} title="Forward (Alt+→)">
            <Icon name="right" />
          </button>
          <button className="icon-btn" onClick={() => onGoFolder(folder)} title="Up to the folder (Backspace)">
            <Icon name="folderUp" />
          </button>
        </div>
        <nav className="crumbs page-crumbs">
          <button onClick={() => onGoFolder("")} data-drop="">
            All folders
          </button>
          {crumbs.map((c, i) => (
            <span key={i} className="crumb">
              <Icon name="chevron" size={13} />
              <button
                onClick={() => onGoFolder(crumbs.slice(0, i + 1).join("/"))}
                data-drop={crumbs.slice(0, i + 1).join("/")}
              >
                {c}
              </button>
            </span>
          ))}
          <span className="crumb">
            <Icon name="chevron" size={13} />
            {isBoard ? titleInput : <span className="crumb-current">{title || "Untitled"}</span>}
          </span>
        </nav>
        <div className="viewer-actions">
          {!IS_MOBILE && (
            <button className="icon-btn" title="Remind me about this" onClick={() => setPanel("remind")}>
              <Icon name="bell" />
            </button>
          )}
          {isRich && (
            <button className="icon-btn" title="History: earlier versions of this note" onClick={() => setPanel("history")}>
              <Icon name="history" />
            </button>
          )}
          <button className="icon-btn desk-only" title="Show in File Explorer" onClick={() => api.revealItem(item.path)}>
            <Icon name="reveal" />
          </button>
          <button className="icon-btn" title="More" onClick={(e) => onMenu(item, e.clientX, e.clientY)}>
            <Icon name="more" />
          </button>
        </div>
      </header>

      <div className="page-body">
        {isBoard ? (
          <Suspense fallback={<div className="viewer-loading">Loading whiteboard…</div>}>
            <WhiteboardEditor key={item.path} path={item.path} onSaved={onChanged} />
          </Suspense>
        ) : isRich ? (
          <RichEditor key={`${item.path}#${reload}`} path={item.path} onSaved={onChanged} header={header} />
        ) : (
          <div className="rich">
            <div className="rich-content plain-head">{header}</div>
            <TextEditor key={item.path} path={item.path} onSaved={onChanged} placeholder="Start writing…" />
          </div>
        )}
      </div>

      {panel === "history" && (
        <HistoryPanel
          path={item.path}
          onClose={() => setPanel(null)}
          onRestored={() => {
            setReload((n) => n + 1);
            onChanged();
            notify?.("Version restored");
          }}
        />
      )}
      {panel === "remind" && (
        <ReminderPanel path={item.path} title={item.title} onClose={() => setPanel(null)} onSaved={(m) => notify?.(m)} />
      )}
    </div>
  );
}
