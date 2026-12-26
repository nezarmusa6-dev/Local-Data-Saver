import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from "react";
import { fileUrl, formatDate, formatSize, parentOf, type Item } from "../api";
import { Icon, kindLabel } from "../icons";
import { FileGlyph, FolderGlyph, KindBadge } from "./TypeIcon";

function hostOf(url: string | null): string {
  if (!url) return "";
  try {
    return new URL(url).host.replace(/^www\./, "");
  } catch {
    return url;
  }
}

export function ItemCard({
  item,
  vaultRoot,
  showFolder,
  onOpen,
  onMenu,
  onDragStart,
  onToggleLock,
  selected,
  onSelect,
}: {
  item: Item;
  vaultRoot: string;
  showFolder?: boolean;
  onOpen: (item: Item, e?: ReactMouseEvent) => void;
  onMenu: (item: Item, x: number, y: number) => void;
  onDragStart?: (item: Item, e: ReactPointerEvent) => void;
  onToggleLock: (item: Item) => void;
  selected?: boolean;
  /** Ticks / unticks the item (the round check in the corner). */
  onSelect?: (item: Item) => void;
}) {
  const src = item.kind === "photo" || item.kind === "video" ? fileUrl(vaultRoot, item.path) : "";

  let body;
  switch (item.kind) {
    case "photo":
      body = <img className="thumb" src={src} alt={item.title} loading="lazy" draggable={false} />;
      break;
    case "video":
      body = (
        <div className="thumb video-thumb">
          <video src={`${src}#t=0.5`} preload="metadata" muted />
          <span className="play-badge">▶</span>
        </div>
      );
      break;
    case "note":
      body = (
        <div className="card-paper">
          <div className="card-paper-title">{item.title}</div>
          <div className="card-text">{item.preview || <em className="muted">Empty page</em>}</div>
        </div>
      );
      break;
    case "message":
      body = (
        <div className="card-text message-preview">
          <div className="bubble">{item.preview || "…"}</div>
        </div>
      );
      break;
    case "link":
      body = (
        <div className="card-center tint-link">
          <KindBadge kind="link" size={52} />
          <span className="card-host">{hostOf(item.url)}</span>
        </div>
      );
      break;
    case "board":
      body = item.preview?.startsWith("data:image") ? (
        <img className="thumb board-thumb" src={item.preview} alt={item.title} draggable={false} />
      ) : (
        <div className="card-center tint-board">
          <KindBadge kind="board" size={52} />
        </div>
      );
      break;
    case "notebook":
      body = (
        <div className="card-center tint-notebook">
          <div className="mini-book" style={{ "--cover": item.accent || "#5b6ae0" } as React.CSSProperties}>
            <span>{item.title}</span>
          </div>
        </div>
      );
      break;
    case "folder":
      body = (
        <div className="card-center tint-folder">
          <FolderGlyph size={78} path={item.path} />
        </div>
      );
      break;
    case "audio":
      body = (
        <div className="card-center tint-audio">
          <KindBadge kind="audio" size={52} />
        </div>
      );
      break;
    default:
      body = (
        <div className="card-center">
          <FileGlyph suffix={item.suffix} size={64} />
        </div>
      );
  }

  const meta =
    item.kind === "folder" || item.kind === "board" || item.kind === "notebook"
      ? item.subtitle
      : item.kind === "message" && item.subtitle
        ? item.subtitle
        : item.kind === "link"
          ? formatDate(item.modified)
          : `${formatDate(item.modified)} · ${formatSize(item.size)}`;

  return (
    <div
      className={`card kind-${item.kind} ${selected ? "selected" : ""}`}
      aria-selected={selected}
      data-drop={item.kind === "folder" ? item.path : undefined}
      onClick={(e) => onOpen(item, e)}
      onPointerDown={(e) => onDragStart?.(item, e)}
      onContextMenu={(e) => {
        e.preventDefault();
        onMenu(item, e.clientX, e.clientY);
      }}
      tabIndex={0}
      onKeyDown={(e) => e.key === "Enter" && onOpen(item)}
    >
      <div className="card-body">
        {body}
        {onSelect && (
          <button
            className={`sel-check ${selected ? "on" : ""}`}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              onSelect(item);
            }}
            title={selected ? "Unselect" : "Select (Ctrl+click)"}
            aria-label={selected ? "Unselect" : "Select"}
          >
            <Icon name="check" size={14} />
          </button>
        )}
        {(item.locked || item.lock_inherited) && (
          <span
            className={`lock-chip ${item.locked ? "" : "inherited"}`}
            title={item.locked ? "Locked: can't be deleted" : "Inside a locked folder: can't be deleted"}
          >
            <Icon name="lock" size={13} />
          </span>
        )}
      </div>
      <div className="card-foot">
        <span title={kindLabel[item.kind]}>
          {item.kind === "folder" ? <FolderGlyph size={26} path={item.path} /> : <KindBadge kind={item.kind} size={26} />}
        </span>
        <div className="card-titles">
          <div className="card-title" title={item.name}>
            {item.title}
          </div>
          <div className="card-meta">
            {showFolder && <span className="card-folder-path">{parentOf(item.path) || "Vault"} · </span>}
            {meta}
          </div>
        </div>
        <button
          className={`lock-btn ${item.locked ? "on" : ""}`}
          disabled={item.lock_inherited}
          onClick={(e) => {
            e.stopPropagation();
            onToggleLock(item);
          }}
          title={
            item.locked
              ? "Locked. Click to unlock"
              : item.lock_inherited
                ? "Protected by a locked folder"
                : "Lock to protect from deleting"
          }
          aria-label={item.locked ? "Unlock" : "Lock"}
        >
          <Icon name={item.locked || item.lock_inherited ? "lock" : "unlock"} size={15} />
        </button>
        <button
          className="row-more visible"
          onClick={(e) => {
            e.stopPropagation();
            onMenu(item, e.clientX, e.clientY);
          }}
          aria-label="Item actions"
        >
          <Icon name="more" size={16} />
        </button>
      </div>
    </div>
  );
}
