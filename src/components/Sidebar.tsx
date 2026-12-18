import { useEffect, useState, type PointerEvent as ReactPointerEvent } from "react";
import type { FolderNode, Kind } from "../api";
import { Icon } from "../icons";
import type { DragTarget } from "../useDragMove";
import { FolderGlyph, KindBadge } from "./TypeIcon";
import { consumeLongPress } from "../longPress";
import { IS_MOBILE } from "../platform";

/** "folder" = browsing folders; otherwise a Library section listing one kind from every folder. */
export type View = "folder" | "todo" | "features" | "reminders" | "notebook" | Exclude<Kind, "folder">;
/** Views that are their own page, not a list of items. */
export const PAGE_VIEWS: View[] = ["todo", "features", "reminders", "notebook"];

export const LIBRARY: { kind: Exclude<Kind, "folder">; label: string }[] = [
  { kind: "note", label: "Notes" },
  { kind: "board", label: "Whiteboards" },
  { kind: "link", label: "Links" },
  { kind: "photo", label: "Photos" },
  { kind: "video", label: "Videos" },
  { kind: "message", label: "Messages" },
  { kind: "audio", label: "Audio" },
  { kind: "doc", label: "Files" },
];

interface Props {
  vaultPath: string;
  folders: FolderNode[];
  current: string;
  view: View;
  onSelect: (path: string) => void;
  onView: (view: Exclude<View, "folder">) => void;
  onNewFolder: (parent: string) => void;
  onFolderMenu: (path: string, name: string, x: number, y: number) => void;
  onChangeVault: () => void;
  onDragStart: (target: DragTarget, e: ReactPointerEvent) => void;
  onUpdates: () => void;
  onTrash: () => void;
  onHotkey: () => void;
  onBackup: () => void;
  onAppearance: () => void;
  updateBadge: boolean;
}

const STORE_KEY = "vault.expandedFolders";

function loadExpanded(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(STORE_KEY) ?? "[]"));
  } catch {
    return new Set();
  }
}

function ancestorsOf(path: string): string[] {
  const parts = path.split("/");
  return parts.slice(0, -1).map((_, i) => parts.slice(0, i + 1).join("/"));
}

interface NodeProps {
  node: FolderNode;
  depth: number;
  current: string | null;
  expanded: Set<string>;
  toggle: (path: string) => void;
  onRowClick: (node: FolderNode) => void;
  onFolderMenu: Props["onFolderMenu"];
  onDragStart: Props["onDragStart"];
}

function Node(p: NodeProps) {
  const { node, depth, current, expanded } = p;
  const isOpen = expanded.has(node.path);
  const hasKids = node.children.length > 0;

  return (
    <div>
      <div
        className={`tree-row ${current === node.path ? "active" : ""}`}
        style={{ paddingLeft: 8 + depth * 14 }}
        data-drop={node.path}
        data-reorder={node.path}
        onClick={() => !consumeLongPress() && p.onRowClick(node)}
        onPointerDown={(e) =>
          p.onDragStart({ path: node.path, title: node.name, name: node.name, kind: "folder" }, e)
        }
        onContextMenu={(e) => {
          e.preventDefault();
          p.onFolderMenu(node.path, node.name, e.clientX, e.clientY);
        }}
      >
        <button
          className={`twisty ${isOpen ? "open" : ""} ${hasKids ? "" : "hidden"}`}
          onClick={(e) => {
            e.stopPropagation();
            p.toggle(node.path);
          }}
          tabIndex={-1}
          aria-label={isOpen ? "Collapse" : "Expand"}
        >
          <Icon name="chevron" size={13} />
        </button>
        <FolderGlyph size={17} open={isOpen && hasKids} path={node.path} />
        <span className="tree-name">{node.name}</span>
        {node.locked && (
          <span className="tree-lock" title="Locked: can't be deleted">
            <Icon name="lock" size={13} />
          </span>
        )}
        {hasKids && <span className="tree-count">{node.children.length}</span>}
        <button
          className="row-more"
          onClick={(e) => {
            e.stopPropagation();
            p.onFolderMenu(node.path, node.name, e.clientX, e.clientY);
          }}
          aria-label="Folder actions"
        >
          <Icon name="more" size={16} />
        </button>
      </div>
      {isOpen && hasKids && (
        <div className="tree-children">
          {node.children.map((c) => (
            <Node key={c.path} {...p} node={c} depth={depth + 1} />
          ))}
        </div>
      )}
    </div>
  );
}

export function Sidebar(props: Props) {
  const { vaultPath, folders, current, view, onSelect, onView, onNewFolder, onChangeVault } = props;
  const vaultName = vaultPath.split(/[\\/]/).filter(Boolean).pop() ?? "Vault";
  const [expanded, setExpanded] = useState<Set<string>>(loadExpanded);
  const [libraryOpen, setLibraryOpen] = useState(() => localStorage.getItem("vault.libraryOpen") !== "0");

  const update = (fn: (s: Set<string>) => void) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      fn(next);
      localStorage.setItem(STORE_KEY, JSON.stringify([...next]));
      return next;
    });

  // Navigating into a folder (from the grid, breadcrumbs or search) reveals it in the tree once.
  useEffect(() => {
    if (current) update((s) => ancestorsOf(current).forEach((a) => s.add(a)));
  }, [current]);

  const toggle = (path: string) => update((s) => (s.has(path) ? s.delete(path) : s.add(path)));

  // First click selects and opens a folder; clicking the selected folder again folds/unfolds it.
  const onRowClick = (node: FolderNode) => {
    if (current === node.path && view === "folder") toggle(node.path);
    else {
      onSelect(node.path);
      update((s) => s.add(node.path));
    }
  };

  return (
    <aside className="sidebar">
      <div className="brand">
        <div className="brand-mark">
          <Icon name="vault" size={18} />
        </div>
        <div className="brand-text">
          <strong>{vaultName}</strong>
          {IS_MOBILE ? (
            <span className="muted small">On this phone</span>
          ) : (
            <button className="link-btn" onClick={onChangeVault} title={vaultPath}>
              Change vault
            </button>
          )}
        </div>
      </div>

      <div className="sidebar-scroll">
        <div
          className={`tree-row root ${view === "folder" && current === "" ? "active" : ""}`}
          data-drop=""
          onClick={() => onSelect("")}
          title="Drop here to move something to the top level"
        >
          <Icon name="home" size={16} className="tree-icon" />
          <span className="tree-name">All folders</span>
        </div>

        <div className={`tree-row lib ${view === "todo" ? "active" : ""}`} onClick={() => onView("todo")}>
          <span className="todo-badge">
            <Icon name="check" size={13} />
          </span>
          <span className="tree-name">To-do</span>
        </div>

        <div className={`tree-row lib ${view === "notebook" ? "active" : ""}`} onClick={() => onView("notebook")}>
          <span className="todo-badge nb-badge">
            <Icon name="book" size={13} />
          </span>
          <span className="tree-name">Notebook</span>
        </div>

        {!IS_MOBILE && (
          <div className={`tree-row lib ${view === "reminders" ? "active" : ""}`} onClick={() => onView("reminders")}>
            <span className="todo-badge feat-badge">
              <Icon name="bell" size={13} />
            </span>
            <span className="tree-name">Reminders</span>
          </div>
        )}

        <div className={`tree-row lib ${view === "features" ? "active" : ""}`} onClick={() => onView("features")}>
          <span className="todo-badge feat-badge">
            <Icon name="star" size={13} />
          </span>
          <span className="tree-name">Features</span>
        </div>

        <div className="tree-head clickable" onClick={() => {
          localStorage.setItem("vault.libraryOpen", libraryOpen ? "0" : "1");
          setLibraryOpen(!libraryOpen);
        }}>
          <span className="tree-head-label">
            <span className={`twisty small ${libraryOpen ? "open" : ""}`}>
              <Icon name="chevron" size={11} />
            </span>
            Library
          </span>
        </div>
        {libraryOpen &&
          LIBRARY.map((l) => (
            <div
              key={l.kind}
              className={`tree-row lib ${view === l.kind ? "active" : ""}`}
              onClick={() => onView(l.kind)}
            >
              <KindBadge kind={l.kind} size={20} />
              <span className="tree-name">{l.label}</span>
            </div>
          ))}

        <div className="tree-head">
          <span>Folders</span>
          <span className="tree-head-actions">
            <button
              className="icon-btn small"
              onClick={() => update((s) => s.clear())}
              title="Collapse all"
              disabled={expanded.size === 0}
            >
              <Icon name="folderUp" size={15} />
            </button>
            <button
              className="icon-btn small"
              onClick={() => onNewFolder(view === "folder" ? current : "")}
              title="New folder here"
            >
              <Icon name="plus" size={15} />
            </button>
          </span>
        </div>

        <nav className="tree" data-drop="" title="">
          {folders.length === 0 && <div className="tree-empty">No folders yet</div>}
          {folders.map((f) => (
            <Node
              key={f.path}
              node={f}
              depth={0}
              current={view === "folder" ? current : null}
              expanded={expanded}
              toggle={toggle}
              onRowClick={onRowClick}
              onFolderMenu={props.onFolderMenu}
              onDragStart={props.onDragStart}
            />
          ))}
          <div className="tree-tail" data-drop="">
            <span>Drop here to move to the top level</span>
          </div>
        </nav>
      </div>

      <div className="sidebar-foot">
        <div className="foot-tools">
          <button onClick={props.onAppearance} title="Theme, colours and fonts">
            <Icon name="palette" size={16} />
            <span>Theme</span>
          </button>
          {!IS_MOBILE && (
            <button onClick={props.onHotkey} title="Shortcuts: open Vault, draw on screen, snip">
              <Icon name="keyboard" size={16} />
              <span>Shortcuts</span>
            </button>
          )}
          {!IS_MOBILE && (
            <button onClick={props.onBackup} title="Backups: open the Vault Backup folder">
              <Icon name="backup" size={16} />
              <span>Backup</span>
            </button>
          )}
          <button onClick={props.onTrash} title="Deleted items">
            <Icon name="trash" size={16} />
            <span>Trash</span>
          </button>
          <button className={props.updateBadge ? "has" : ""} onClick={props.onUpdates} title="App updates">
            <Icon name="upload" size={16} />
            <span>Update</span>
            {props.updateBadge && <span className="badge-dot" />}
          </button>
        </div>
        <div className="foot-status">
          <span className="dot" /> Local only · nothing leaves this device
        </div>
      </div>
    </aside>
  );
}
