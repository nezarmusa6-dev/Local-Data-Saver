import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { onBackButtonPress } from "@tauri-apps/api/app";
import { IS_MOBILE } from "./platform";
import { consumeLongPress, startLongPress } from "./longPress";
import { PhoneUpdatePanel } from "./components/PhoneUpdatePanel";
import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from "react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { api, errText, flushAll, parentOf, type FolderNode, type Item, type Kind } from "./api";
import { Icon } from "./icons";
import { LIBRARY, PAGE_VIEWS, Sidebar, type View } from "./components/Sidebar";
import { RemindersPage } from "./components/RemindersPage";
import { NotePage } from "./components/NotePage";
import { HotkeyPanel } from "./components/HotkeyPanel";
import { BackupPanel } from "./components/BackupPanel";
import { LogoPanel } from "./components/LogoPanel";
import { AppearancePanel } from "./components/AppearancePanel";
import { loadFolderIcons } from "./folderIcons";
import { listen } from "@tauri-apps/api/event";
import type { Reminder } from "./api";
import { TodoPage } from "./components/TodoPage";
import { NotebookFile, NotebookPage, migrateOldNotebooks, newBookJson } from "./components/NotebookPage";
import { FeaturesPage } from "./components/FeaturesPage";
import { FolderGlyph, KindBadge } from "./components/TypeIcon";
import { useDragMove, type Place } from "./useDragMove";
import { UpdatePanel } from "./components/UpdatePanel";
import { updates, importBlob, phone, trash, formatSize, getDropTarget } from "./api";
import { ItemCard } from "./components/ItemCard";
import { Viewer } from "./components/Viewer";
import { ConfirmModal, FormModal, MoveModal, type Field } from "./components/Modals";
import "./App.css";

type Target = { path: string; title: string; kind: Kind; name: string; locked?: boolean; lock_inherited?: boolean };

/** Names of the folders directly inside `parent`, in their current (sidebar) order. */
function childFolders(nodes: FolderNode[], parent: string): string[] {
  if (!parent) return nodes.map((n) => n.name);
  for (const n of nodes) {
    if (n.path === parent) return n.children.map((c) => c.name);
    if (parent.startsWith(n.path + "/")) return childFolders(n.children, parent);
  }
  return [];
}

function lockedFolderSet(nodes: FolderNode[], out = new Set<string>()): Set<string> {
  for (const n of nodes) {
    if (n.locked) out.add(n.path);
    lockedFolderSet(n.children, out);
  }
  return out;
}

type ModalState =
  | { type: "form"; title: string; fields: Field[]; submitLabel?: string; onSubmit: (v: Record<string, string>) => Promise<void> }
  | { type: "confirm"; title: string; message: string; confirmLabel: string; onConfirm: () => Promise<void> }
  | { type: "move"; targets: Target[] }
  | { type: "vault" }
  | { type: "update" }
  | { type: "hotkey" }
  | { type: "backup" }
  | { type: "appearance" }
  | { type: "logo"; path: string; name: string }
  | null;

const FILTERS: { key: Kind | "all"; label: string }[] = [
  { key: "all", label: "All" },
  { key: "note", label: "Notes" },
  { key: "link", label: "Links" },
  { key: "photo", label: "Photos" },
  { key: "video", label: "Videos" },
  { key: "message", label: "Messages" },
  { key: "board", label: "Whiteboards" },
  { key: "notebook", label: "Notebooks" },
  { key: "doc", label: "Files" },
];

const MESSAGE_SOURCES = ["WhatsApp", "Telegram", "Discord", "Instagram", "SMS", "Email", "Messenger", "Other"];

const looksLikeUrl = (s: string) => /^(https?:\/\/|www\.)\S+$/i.test(s.trim());

export default function App() {
  const [vault, setVault] = useState<string | null | undefined>(undefined);
  const [folders, setFolders] = useState<FolderNode[]>([]);
  const [current, setCurrent] = useState("");
  const [view, setView] = useState<View>("folder");
  const [library, setLibrary] = useState<Item[]>([]);
  const [page, setPage] = useState<Item | null>(null);
  /** Bumped on every refresh, so pages that list things (Notebooks) reload too. */
  const [stamp, setStamp] = useState(0);
  const [items, setItems] = useState<Item[]>([]);
  const [filter, setFilter] = useState<Kind | "all">("all");
  const [query, setQuery] = useState("");
  const [scopeAll, setScopeAll] = useState(true);
  const [results, setResults] = useState<Item[] | null>(null);
  const [viewing, setViewing] = useState<Item | null>(null);
  const [modal, setModal] = useState<ModalState>(null);
  const [menu, setMenu] = useState<{ target: Target; x: number; y: number } | null>(null);
  const [newMenu, setNewMenu] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [updateBadge, setUpdateBadge] = useState(false);
  const [drawer, setDrawer] = useState(false);
  // Multi-select: paths of the ticked items in the grid, and whether "Select" mode is on.
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [selectMode, setSelectMode] = useState(false);
  const selectAnchor = useRef<string | null>(null);
  const pickFiles = useRef<HTMLInputElement>(null);
  const pickGallery = useRef<HTMLInputElement>(null);
  const pickCamera = useRef<HTMLInputElement>(null);
  const [toast, setToast] = useState<{ text: string; error?: boolean } | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const currentRef = useRef(current);
  currentRef.current = current;
  const pageRef = useRef(page);
  pageRef.current = page;
  const viewingRef = useRef(viewing);
  viewingRef.current = viewing;
  const viewRef = useRef(view);
  viewRef.current = view;

  // Reminders that came due while Vault was running; shown one at a time.
  const [due, setDue] = useState<Reminder[]>([]);
  useEffect(() => {
    const off = listen<Reminder>("reminder-due", (e) => setDue((d) => [...d, e.payload]));
    return () => void off.then((f) => f());
  }, []);
  // A snip finished in its overlay window: show it.
  const refreshRef = useRef<() => void>(() => {});
  useEffect(() => {
    const off = listen<string>("snip-saved", () => {
      setToast({ text: "Snip saved to the “Snips” folder" });
      window.setTimeout(() => setToast((t) => (t?.text.startsWith("Snip saved") ? null : t)), 3200);
      refreshRef.current();
    });
    return () => void off.then((f) => f());
  }, []);
  // While searching, say if files are still being read (PDFs, Office files, pictures).
  const [reading, setReading] = useState(0);

  const notify = useCallback((text: string, error = false) => {
    setToast({ text, error });
    window.setTimeout(() => setToast((t) => (t?.text === text ? null : t)), 3200);
  }, []);

  // ---------- data loading ----------
  useEffect(() => {
    api.getVault().then((v) => setVault(v ?? null));
  }, []);

  const runSearch = useCallback(
    async (q: string) => {
      const typeFilter = filter !== "all" ? ` type:${filter}` : "";
      if (!q.trim()) return setResults(null);
      try {
        setResults(await api.search(q + typeFilter, scopeAll ? undefined : currentRef.current));
      } catch (err) {
        notify(errText(err), true);
      }
    },
    [filter, scopeAll, notify],
  );

  const refresh = useCallback(async () => {
    if (!vault) return;
    try {
      const [f, i] = await Promise.all([api.listFolders(), api.listItems(currentRef.current), loadFolderIcons()]);
      setFolders(f);
      setItems(i);
      setStamp((n) => n + 1);
      if (viewRef.current !== "folder" && !PAGE_VIEWS.includes(viewRef.current)) setLibrary(await api.search(`type:${viewRef.current}`));
    } catch (err) {
      // Folder probably vanished (deleted/renamed outside the app): fall back to the top level.
      if (currentRef.current) setCurrent("");
      else notify(errText(err), true);
    }
    if (query.trim()) runSearch(query);
  }, [vault, query, runSearch, notify]);

  refreshRef.current = refresh;
  // Notebooks from older versions lived in the hidden .vault folder: move them into a real folder.
  useEffect(() => {
    if (!vault) return;
    migrateOldNotebooks().then((moved) => {
      if (!moved) return;
      notify('Your notebooks are now files in the "Notebooks" folder');
      refreshRef.current();
    });
  }, [vault, notify]);
  useEffect(() => {
    refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vault, current, view]);

  useEffect(() => {
    const t = window.setTimeout(() => runSearch(query), 180);
    return () => window.clearTimeout(t);
  }, [query, runSearch]);

  // Pick up changes made outside the app (Explorer, sync) when the window regains focus.
  useEffect(() => {
    const checkUpdates = () =>
      !IS_MOBILE &&
      updates
        .status()
        .then((s) => setUpdateBadge(s.changes_pending || s.phase === "ready"))
        .catch(() => {});
    checkUpdates();
    const onFocus = () => {
      refresh();
      checkUpdates();
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [refresh]);

  // ---------- navigation history (Back / Forward / Up) ----------
  type Loc = { view: View; folder: string; pagePath: string | null };
  const hist = useRef<{ stack: Loc[]; i: number }>({ stack: [{ view: "folder", folder: "", pagePath: null }], i: 0 });
  const [, setHistTick] = useState(0);

  const applyLoc = useCallback((loc: Loc, pageItem?: Item | null) => {
    setDrawer(false);
    setView(loc.view);
    setCurrent(loc.folder);
    setQuery("");
    setViewing(null);
    if (loc.view !== "folder" && !PAGE_VIEWS.includes(loc.view)) {
      setLibrary([]);
      api.search(`type:${loc.view}`).then(setLibrary);
    }
    if (!loc.pagePath) setPage(null);
    else if (pageItem) setPage(pageItem);
    else api.getItem(loc.pagePath).then(setPage).catch(() => setPage(null));
    setHistTick((n) => n + 1);
  }, []);

  const navigate = useCallback(
    (loc: Loc, pageItem?: Item | null) => {
      const h = hist.current;
      const cur = h.stack[h.i];
      if (cur.view !== loc.view || cur.folder !== loc.folder || cur.pagePath !== loc.pagePath) {
        h.stack = [...h.stack.slice(0, h.i + 1), loc].slice(-100);
        h.i = h.stack.length - 1;
      }
      applyLoc(loc, pageItem);
    },
    [applyLoc],
  );

  const goBack = useCallback(() => {
    const h = hist.current;
    if (h.i > 0) applyLoc(h.stack[--h.i]);
  }, [applyLoc]);
  const goForward = useCallback(() => {
    const h = hist.current;
    if (h.i < h.stack.length - 1) applyLoc(h.stack[++h.i]);
  }, [applyLoc]);

  const goTo = useCallback((path: string) => navigate({ view: "folder", folder: path, pagePath: null }), [navigate]);

  const goUp = useCallback(() => {
    if (pageRef.current) return goTo(parentOf(pageRef.current.path));
    if (viewRef.current !== "folder") return goTo(currentRef.current);
    if (currentRef.current) goTo(parentOf(currentRef.current));
  }, [goTo]);

  const openLibrary = useCallback(
    (kind: Exclude<View, "folder">) => navigate({ view: kind, folder: currentRef.current, pagePath: null }),
    [navigate],
  );

  const openItem = useCallback(
    (item: Item) => {
      if (item.kind === "folder") goTo(item.path);
      else if (item.kind === "note" || item.kind === "board" || item.kind === "notebook")
        navigate({ view: "folder", folder: parentOf(item.path), pagePath: item.path }, item);
      else setViewing(item);
    },
    [goTo, navigate],
  );

  const canBack = hist.current.i > 0;
  const canForward = hist.current.i < hist.current.stack.length - 1;

  /** Keep the open folder / page / viewer pointing at the right place after a rename or move. */
  const followPath = useCallback(async (oldPath: string, newPath: string) => {
    const remap = (p: string) => (p === oldPath || p.startsWith(oldPath + "/") ? newPath + p.slice(oldPath.length) : p);
    setCurrent((c) => remap(c));
    hist.current.stack = hist.current.stack.map((l) => ({
      ...l,
      folder: remap(l.folder),
      pagePath: l.pagePath && remap(l.pagePath),
    }));
    const pg = pageRef.current;
    if (pg && remap(pg.path) !== pg.path) setPage(await api.getItem(remap(pg.path)));
    const vw = viewingRef.current;
    if (vw && remap(vw.path) !== vw.path) setViewing(await api.getItem(remap(vw.path)));
  }, []);

  // ---------- importing ----------
  const importPaths = useCallback(
    async (paths: string[]) => {
      if (!paths.length) return;
      setToast({ text: `Copying ${paths.length} item${paths.length === 1 ? "" : "s"} into the vault…` });
      try {
        const r = await api.importFiles(currentRef.current, paths);
        notify(
          r.errors.length
            ? `Added ${r.imported}, ${r.errors.length} failed: ${r.errors[0]}`
            : `Added ${r.imported} file${r.imported === 1 ? "" : "s"}`,
          r.errors.length > 0,
        );
        refresh();
      } catch (err) {
        notify(errText(err), true);
      }
    },
    [notify, refresh],
  );

  useEffect(() => {
    if (!vault || IS_MOBILE) return;
    const unlisten = getCurrentWebview().onDragDropEvent((event) => {
      const p = event.payload;
      if (p.type === "enter" || p.type === "over") setDragging(true);
      else if (p.type === "leave") setDragging(false);
      else if (p.type === "drop") {
        setDragging(false);
        const intoNote = getDropTarget();
        if (intoNote) intoNote(p.paths);
        else importPaths(p.paths);
      }
    });
    return () => {
      unlisten.then((f) => f()).catch(() => {});
    };
  }, [vault, importPaths]);

  /** Phone: save files chosen from the gallery, camera or file picker. */
  const importPicked = useCallback(
    async (list: FileList | null) => {
      const files = Array.from(list ?? []);
      if (!files.length) return;
      setToast({ text: `Saving ${files.length} item${files.length === 1 ? "" : "s"}…` });
      let ok = 0;
      const failed: string[] = [];
      for (const f of files) {
        try {
          await importBlob(currentRef.current, f);
          ok++;
        } catch (err) {
          failed.push(`${f.name}: ${errText(err)}`);
        }
      }
      notify(failed.length ? `Saved ${ok}, ${failed.length} failed: ${failed[0]}` : `Saved ${ok} item${ok === 1 ? "" : "s"}`, failed.length > 0);
      refresh();
    },
    [notify, refresh],
  );

  // ---------- creation flows ----------
  const newNote = useCallback(() => {
    setModal({
      type: "form",
      title: "New note",
      submitLabel: "Create",
      fields: [{ key: "title", label: "Title", placeholder: "Untitled", initial: "" }],
      onSubmit: async (v) => {
        const path = await api.createNote(currentRef.current, v.title || "Untitled");
        await refresh();
        openItem(await api.getItem(path));
      },
    });
  }, [refresh, openItem]);

  const newBoard = useCallback(() => {
    setModal({
      type: "form",
      title: "New whiteboard",
      submitLabel: "Create",
      fields: [{ key: "title", label: "Name", placeholder: "Untitled board" }],
      onSubmit: async (v) => {
        const path = await api.createBoard(currentRef.current, v.title || "Untitled board");
        await refresh();
        openItem(await api.getItem(path));
      },
    });
  }, [refresh, openItem]);

  const newNotebook = useCallback(() => {
    setModal({
      type: "form",
      title: "New notebook",
      submitLabel: "Create",
      fields: [{ key: "title", label: "Name", placeholder: "Notebook" }],
      onSubmit: async (v) => {
        const name = v.title || "Notebook";
        const path = await api.createNotebook(currentRef.current, name, newBookJson(name));
        await refresh();
        openItem(await api.getItem(path));
      },
    });
  }, [refresh, openItem]);

  const newLink = useCallback(
    (url = "") => {
      setModal({
        type: "form",
        title: "Save a link",
        fields: [
          { key: "url", label: "URL", placeholder: "https://…", initial: url, required: true },
          { key: "title", label: "Name (optional)", placeholder: "Defaults to the website name" },
        ],
        onSubmit: async (v) => {
          await api.saveLink(currentRef.current, v.url, v.title);
          notify("Link saved");
          refresh();
        },
      });
    },
    [notify, refresh],
  );

  const newMessage = useCallback(
    (text = "") => {
      setModal({
        type: "form",
        title: "Save a message",
        fields: [
          { key: "text", label: "Message", multiline: true, initial: text, required: true, placeholder: "Paste the message here…" },
          { key: "sender", label: "From", placeholder: "Who sent it" },
          { key: "source", label: "App", placeholder: "WhatsApp, Telegram, SMS…", options: MESSAGE_SOURCES },
          { key: "title", label: "Name (optional)", placeholder: "Defaults to the first words" },
        ],
        onSubmit: async (v) => {
          await api.saveMessage({
            folder: currentRef.current,
            title: v.title,
            sender: v.sender,
            source: v.source,
            date: new Date().toISOString(),
            text: v.text,
          });
          notify("Message saved");
          refresh();
        },
      });
    },
    [notify, refresh],
  );

  const newFolder = useCallback(
    (parent: string) => {
      setModal({
        type: "form",
        title: parent ? `New folder in "${parent.split("/").pop()}"` : "New folder",
        submitLabel: "Create",
        fields: [{ key: "name", label: "Folder name", required: true }],
        onSubmit: async (v) => {
          const path = await api.createFolder(parent, v.name);
          await refresh();
          goTo(path);
        },
      });
    },
    [refresh, goTo],
  );

  const addFiles = useCallback(async () => {
    if (IS_MOBILE) return pickFiles.current?.click();
    const picked = await openDialog({ multiple: true, title: "Add files to vault" });
    if (picked) importPaths(Array.isArray(picked) ? picked : [picked]);
  }, [importPaths]);

  const addFolders = useCallback(async () => {
    const picked = await openDialog({ directory: true, multiple: true, title: "Add folders (with everything inside)" });
    if (picked) importPaths(Array.isArray(picked) ? picked : [picked]);
  }, [importPaths]);

  // ---------- item actions ----------
  const rename = (t: Target) =>
    setModal({
      type: "form",
      title: `Rename ${t.kind === "folder" ? "folder" : "item"}`,
      fields: [{ key: "title", label: "Name", initial: t.title, required: true }],
      onSubmit: async (v) => {
        await flushAll();
        const newPath = await api.rename(t.path, v.title);
        await followPath(t.path, newPath);
        refresh();
      },
    });

  const toggleLock = async (t: Target) => {
    try {
      const lock = !t.locked;
      await api.setLock(t.path, lock);
      notify(lock ? `Locked “${t.title}”: it can't be deleted until you unlock it` : `Unlocked “${t.title}”`);
      for (const [cur, set] of [
        [pageRef.current, setPage],
        [viewingRef.current, setViewing],
      ] as const) {
        if (cur?.path === t.path) set(await api.getItem(t.path));
      }
      refresh();
    } catch (err) {
      notify(errText(err), true);
    }
  };

  const openTrash = async () => {
    try {
      const t = await trash.info();
      if (!t.count) return notify("Trash is empty");
      setModal({
        type: "confirm",
        title: "Empty trash?",
        message: `${t.count} deleted item${t.count === 1 ? "" : "s"} (${formatSize(t.bytes)}) will be removed for good. This frees the space but can't be undone.`,
        confirmLabel: "Empty trash",
        onConfirm: async () => {
          await trash.empty();
          notify(`Freed ${formatSize(t.bytes)}`);
        },
      });
    } catch (err) {
      notify(errText(err), true);
    }
  };

  const remove = (t: Target) => {
    if (t.locked || t.lock_inherited) {
      notify(
        t.locked ? `“${t.title}” is locked. Unlock it first to delete it.` : `“${t.title}” is inside a locked folder.`,
        true,
      );
      return;
    }
    setModal({
      type: "confirm",
      title: `Delete "${t.title}"?`,
      message:
        t.kind === "folder"
          ? "The folder and everything inside it moves to the vault trash (.vault/trash). You can restore it from there."
          : "It moves to the vault trash (.vault/trash). You can restore it from there.",
      confirmLabel: "Delete",
      onConfirm: async () => {
        await flushAll();
        await api.remove(t.path);
        const inside = (p?: string) => !!p && (p === t.path || p.startsWith(t.path + "/"));
        if (inside(currentRef.current)) setCurrent(parentOf(t.path));
        if (inside(pageRef.current?.path)) setPage(null);
        if (inside(viewingRef.current?.path)) setViewing(null);
        notify("Moved to trash");
        refresh();
      },
    });
  };

  const foldersRef = useRef(folders);
  foldersRef.current = folders;

  /** Put folder `name` before/after `ref` among the folders in `parent`, and save that order. */
  const placeFolder = useCallback(async (parent: string, name: string, place: Place) => {
    const refName = place.ref.split("/").pop()!;
    const names = childFolders(foldersRef.current, parent).filter((n) => n !== name);
    if (!names.includes(refName)) names.push(refName);
    const i = names.indexOf(refName) + (place.where === "after" ? 1 : 0);
    names.splice(i, 0, name);
    await api.setFolderOrder(parent, names);
  }, []);

  const moveTo = useCallback(
    async (t: Target, dest: string, place: Place | null = null) => {
      try {
        await flushAll();
        let newPath = t.path;
        if (parentOf(t.path) !== dest) {
          newPath = await api.move(t.path, dest);
          await followPath(t.path, newPath);
        }
        if (place && t.kind === "folder") await placeFolder(dest, newPath.split("/").pop()!, place);
        if (newPath !== t.path)
          notify(`Moved “${t.title}” to ${dest ? `“${dest.split("/").pop()}”` : "the top level"}`);
        refresh();
      } catch (err) {
        notify(errText(err), true);
      }
    },
    [followPath, notify, refresh, placeFolder],
  );

  const clearSelection = useCallback(() => {
    setSelected(new Set());
    setSelectMode(false);
    selectAnchor.current = null;
  }, []);

  /** Moves several items into `dest`. Items inside a folder that is also being moved go along with it. */
  const moveMany = useCallback(
    async (targets: Target[], dest: string) => {
      const list = targets.filter((t) => !targets.some((o) => o !== t && t.path.startsWith(o.path + "/")));
      await flushAll();
      let moved = 0;
      const errors: string[] = [];
      for (const t of list) {
        if (parentOf(t.path) === dest) continue;
        try {
          const newPath = await api.move(t.path, dest);
          await followPath(t.path, newPath);
          moved++;
        } catch (err) {
          errors.push(`${t.title}: ${errText(err)}`);
        }
      }
      const where = dest ? `“${dest.split("/").pop()}”` : "the top level";
      if (errors.length) notify(`Moved ${moved}, ${errors.length} failed: ${errors[0]}`, true);
      else if (moved) notify(`Moved ${moved} item${moved === 1 ? "" : "s"} to ${where}`);
      clearSelection();
      refresh();
    },
    [followPath, notify, refresh, clearSelection],
  );

  const removeMany = (targets: Target[]) => {
    const locked = targets.filter((t) => t.locked || t.lock_inherited);
    const list = targets.filter((t) => !t.locked && !t.lock_inherited);
    if (!list.length) return notify("Those items are locked. Unlock them first to delete them.", true);
    const folders = list.filter((t) => t.kind === "folder").length;
    setModal({
      type: "confirm",
      title: `Delete ${list.length} item${list.length === 1 ? "" : "s"}?`,
      message:
        `They move to the vault trash (.vault/trash), where you can restore them.` +
        (folders ? ` ${folders} of them ${folders === 1 ? "is a folder" : "are folders"}: everything inside goes too.` : "") +
        (locked.length ? ` ${locked.length} locked item${locked.length === 1 ? " is" : "s are"} kept.` : ""),
      confirmLabel: "Delete",
      onConfirm: async () => {
        await flushAll();
        const errors: string[] = [];
        let done = 0;
        for (const t of list.filter((t) => !list.some((o) => o !== t && t.path.startsWith(o.path + "/")))) {
          try {
            await api.remove(t.path);
            done++;
          } catch (err) {
            errors.push(`${t.title}: ${errText(err)}`);
          }
        }
        notify(errors.length ? `Deleted ${done}, ${errors.length} failed: ${errors[0]}` : `Moved ${done} item${done === 1 ? "" : "s"} to trash`, errors.length > 0);
        clearSelection();
        refresh();
      },
    });
  };

  /** Move a folder one step up or down among its siblings (menu / phone friendly). */
  const nudgeFolder = useCallback(
    async (t: Target, dir: -1 | 1) => {
      const parent = parentOf(t.path);
      const names = childFolders(foldersRef.current, parent);
      const i = names.indexOf(t.name);
      const j = i + dir;
      if (i < 0 || j < 0 || j >= names.length) return;
      [names[i], names[j]] = [names[j], names[i]];
      try {
        await api.setFolderOrder(parent, names);
        refresh();
      } catch (err) {
        notify(errText(err), true);
      }
    },
    [notify, refresh],
  );

  // Dragging one of several ticked items moves all of them.
  const selectedRef = useRef(selected);
  selectedRef.current = selected;
  const shownRef = useRef<Item[]>([]);
  const dropMove = useCallback(
    (t: Target, dest: string, place: Place | null) => {
      const sel = selectedRef.current;
      if (sel.size > 1 && sel.has(t.path)) return void moveMany(shownRef.current.filter((i) => sel.has(i.path)), dest);
      return moveTo(t, dest, place);
    },
    [moveMany, moveTo],
  );
  const { drag, begin: beginDrag, suppressClick } = useDragMove(dropMove);

  /** Mouse: drag to move. Touch: long-press opens the item's menu (scrolling stays free). */
  const onItemPointer = (t: Target, e: ReactPointerEvent) => {
    if (e.pointerType === "mouse") beginDrag(t, e);
    else startLongPress(e, (x, y) => setMenu({ target: t, x, y }));
  };

  const toggleSelect = (item: Item) => {
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(item.path)) n.delete(item.path);
      else n.add(item.path);
      return n;
    });
    selectAnchor.current = item.path;
  };

  /** Click: open. Ctrl+click: tick it. Shift+click: tick everything from the last ticked one. While items are ticked, a click ticks too. */
  const openTarget = (item: Item, e?: ReactMouseEvent) => {
    if (suppressClick.current || consumeLongPress()) return;
    if (e?.shiftKey && selectAnchor.current) {
      const list = shownRef.current;
      const a = list.findIndex((i) => i.path === selectAnchor.current);
      const b = list.findIndex((i) => i.path === item.path);
      if (a >= 0 && b >= 0) {
        const [from, to] = a < b ? [a, b] : [b, a];
        setSelected((s) => new Set([...s, ...list.slice(from, to + 1).map((i) => i.path)]));
        return;
      }
    }
    if (e?.ctrlKey || e?.metaKey || e?.shiftKey || selectMode || selectedRef.current.size > 0) return toggleSelect(item);
    openItem(item);
  };

  // ---------- keyboard + paste ----------
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === "k") {
        e.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
      } else if (mod && e.key.toLowerCase() === "n" && !modal && !viewing && !page) {
        e.preventDefault();
        newNote();
      } else if (
        mod &&
        e.key.toLowerCase() === "a" &&
        !modal &&
        !viewing &&
        !page &&
        !(e.target instanceof Element && e.target.closest("input, textarea, select, [contenteditable=true]"))
      ) {
        e.preventDefault();
        setSelected(new Set(shownRef.current.map((i) => i.path)));
      } else if (e.key === "Escape") {
        setMenu(null);
        setNewMenu(false);
        if (!modal && !viewing) {
          setSelected(new Set());
          setSelectMode(false);
        }
      } else if (e.altKey && e.key === "ArrowLeft") {
        e.preventDefault();
        goBack();
      } else if (e.altKey && e.key === "ArrowRight") {
        e.preventDefault();
        goForward();
      } else if (
        e.key === "Backspace" &&
        !modal &&
        !viewing &&
        !(e.target instanceof Element && e.target.closest("input, textarea, select, [contenteditable=true]"))
      ) {
        e.preventDefault();
        goUp();
      }
    };
    // Mouse side buttons (back = 3, forward = 4).
    const onMouse = (e: MouseEvent) => {
      if (e.button === 3 || e.button === 4) {
        e.preventDefault();
        if (e.button === 3) goBack();
        else goForward();
      }
    };
    window.addEventListener("mouseup", onMouse);
    const onPaste = (e: ClipboardEvent) => {
      if (modal || viewing || page || !vault) return;
      if (e.target instanceof Element && e.target.closest("input, textarea, [contenteditable=true]")) return;
      const files = Array.from(e.clipboardData?.files ?? []);
      if (files.length) {
        notify("To add files, drag them in or use New → Add files", true);
        return;
      }
      const text = e.clipboardData?.getData("text") ?? "";
      if (!text.trim()) return;
      e.preventDefault();
      if (looksLikeUrl(text)) newLink(text.trim());
      else newMessage(text);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("paste", onPaste);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("paste", onPaste);
      window.removeEventListener("mouseup", onMouse);
    };
  }, [modal, viewing, page, vault, newNote, newLink, newMessage, notify, goBack, goForward, goUp]);

  // Android back button / gesture: close whatever is on top, otherwise step back; at the start, quit.
  const backState = useRef({ menu, modal, viewing, drawer, newMenu, page });
  backState.current = { menu, modal, viewing, drawer, newMenu, page };
  useEffect(() => {
    if (!IS_MOBILE) return;
    const sub = onBackButtonPress(() => {
      const st = backState.current;
      if (st.menu) setMenu(null);
      else if (st.newMenu) setNewMenu(false);
      else if (st.modal) setModal(null);
      else if (st.viewing) setViewing(null);
      else if (st.drawer) setDrawer(false);
      else if (hist.current.i > 0) goBack();
      else if (st.page) goTo(parentOf(st.page.path));
      else if (currentRef.current) goTo(parentOf(currentRef.current));
      else phone.quit();
    });
    return () => {
      sub.then((l) => l.unregister()).catch(() => {});
    };
  }, [goBack, goTo]);

  // ---------- derived ----------
  const shown = useMemo(() => {
    const list = results ?? (view !== "folder" ? library : items);
    return results || filter === "all" ? list : list.filter((i) => i.kind === filter || i.kind === "folder");
  }, [results, items, library, view, filter]);
  shownRef.current = shown;
  // Keep only ticked items that are still on screen (after moving folder, searching, deleting…).
  useEffect(() => {
    setSelected((s) => {
      if (!s.size) return s;
      const paths = new Set(shown.map((i) => i.path));
      const keep = [...s].filter((p) => paths.has(p));
      return keep.length === s.size ? s : new Set(keep);
    });
  }, [shown]);
  useEffect(() => {
    if (page) {
      setSelected(new Set());
      setSelectMode(false);
    }
  }, [page]);
  const selectedItems = shown.filter((i) => selected.has(i.path));
  const selecting = selectMode || selected.size > 0;

  const crumbs = current ? current.split("/") : [];
  const searching = results !== null;
  useEffect(() => {
    if (!searching || IS_MOBILE) return setReading(0);
    const check = () => api.searchStatus().then(setReading).catch(() => {});
    check();
    const t = window.setInterval(check, 3000);
    return () => window.clearInterval(t);
  }, [searching]);
  const folderName = current.split("/").pop() || "Vault";
  const libLabel = LIBRARY.find((l) => l.kind === view)?.label ?? "";

  // ---------- render ----------
  if (vault === undefined) return <div className="splash" />;

  if (vault === null) {
    return (
      <div className="setup">
        <VaultSetup
          onDone={(p) => {
            setVault(p);
            setCurrent("");
          }}
        />
      </div>
    );
  }

  return (
    <div
      className={`app ${IS_MOBILE ? "mobile" : ""} ${drawer ? "drawer-open" : ""}`}
      onClick={() => (setMenu(null), setNewMenu(false))}
    >
      {drawer && <div className="drawer-backdrop" onClick={() => setDrawer(false)} />}
      <Sidebar
        vaultPath={vault}
        folders={folders}
        current={current}
        view={view}
        onSelect={goTo}
        onView={openLibrary}
        onDragStart={onItemPointer}
        onNewFolder={newFolder}
        onFolderMenu={(path, name, x, y) => {
          const locks = lockedFolderSet(folders);
          const lock_inherited = [...locks].some((l) => path.startsWith(l + "/"));
          setMenu({ target: { path, name, title: name, kind: "folder", locked: locks.has(path), lock_inherited }, x, y });
        }}
        onChangeVault={() => setModal({ type: "vault" })}
        onUpdates={() => setModal({ type: "update" })}
        onTrash={openTrash}
        onHotkey={() => setModal({ type: "hotkey" })}
        onBackup={() => setModal({ type: "backup" })}
        onAppearance={() => setModal({ type: "appearance" })}
        updateBadge={updateBadge}
      />

      <main className="main">
        {view === "todo" && !page ? (
          <TodoPage onMenu={() => setDrawer(true)} notify={notify} />
        ) : view === "notebook" && !page ? (
          <NotebookPage
            onMenu={() => setDrawer(true)}
            notify={notify}
            onOpen={openItem}
            onGoFolder={goTo}
            onItemMenu={(item, x, y) => setMenu({ target: item, x, y })}
            onChanged={refresh}
            folder={current}
            stamp={stamp}
          />
        ) : view === "reminders" && !page ? (
          <RemindersPage
            onMenu={() => setDrawer(true)}
            notify={notify}
            onOpen={(path) => api.getItem(path).then(openItem).catch(() => notify("That note is no longer in the vault", true))}
          />
        ) : view === "features" && !page ? (
          <FeaturesPage onMenu={() => setDrawer(true)} />
        ) : page?.kind === "notebook" ? (
          <NotebookFile
            item={page}
            onBack={goBack}
            onGoFolder={goTo}
            onRename={async (title) => {
              const newPath = await api.rename(page.path, title);
              await followPath(page.path, newPath);
              refresh();
              return newPath;
            }}
            onChanged={refresh}
            notify={notify}
          />
        ) : page ? (
          <NotePage
            item={page}
            onBack={goBack}
            onForward={goForward}
            canBack={canBack}
            canForward={canForward}
            onGoFolder={goTo}
            onRename={async (title) => {
              await flushAll();
              const newPath = await api.rename(page.path, title);
              await followPath(page.path, newPath);
              refresh();
            }}
            onChanged={refresh}
            onMenu={(item, x, y) => setMenu({ target: item, x, y })}
            notify={notify}
          />
        ) : (
        <>
        <header className="topbar">
          <div className="nav-btns">
            <button className="icon-btn mobile-only" onClick={() => setDrawer(true)} title="Folders">
              <Icon name="menu" />
            </button>
            <button className="icon-btn desk-only" onClick={goBack} disabled={!canBack} title="Back (Alt+←)">
              <Icon name="left" />
            </button>
            <button className="icon-btn desk-only" onClick={goForward} disabled={!canForward} title="Forward (Alt+→)">
              <Icon name="right" />
            </button>
            <button
              className="icon-btn"
              onClick={goUp}
              disabled={view === "folder" && !current}
              title="Up to the parent folder (Backspace)"
            >
              <Icon name="folderUp" />
            </button>
          </div>
          <div className="search">
            <Icon name="search" size={17} />
            <input
              ref={searchRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={IS_MOBILE ? "Search everything…" : "Search everything…   try  type:photo  or  type:link"}
              onKeyDown={(e) => e.key === "Escape" && setQuery("")}
            />
            {query && (
              <button className="icon-btn small" onClick={() => setQuery("")} aria-label="Clear search">
                <Icon name="close" size={15} />
              </button>
            )}
            <kbd className="desk-only">Ctrl K</kbd>
          </div>

          <div className="new-wrap" onClick={(e) => e.stopPropagation()}>
            <button className="btn primary new-btn" onClick={() => setNewMenu(!newMenu)}>
              <Icon name="plus" size={16} /> <span className="new-label">New</span>
            </button>
            {newMenu && IS_MOBILE && <div className="sheet-backdrop" onClick={() => setNewMenu(false)} />}
            {newMenu && (
              <div className={`dropdown ${IS_MOBILE ? "sheet" : ""}`} onClick={() => setNewMenu(false)}>
                {IS_MOBILE && <div className="sheet-handle" />}
                <button onClick={newNote}>
                  <Icon name="note" size={16} /> Note <kbd className="desk-only">Ctrl N</kbd>
                </button>
                <button onClick={() => newLink()}>
                  <Icon name="link" size={16} /> Link
                </button>
                <button onClick={() => newMessage()}>
                  <Icon name="message" size={16} /> Message
                </button>
                <button onClick={newBoard}>
                  <Icon name="board" size={16} /> Whiteboard
                </button>
                <button onClick={newNotebook}>
                  <Icon name="notebook" size={16} /> Notebook
                </button>
                <hr />
                {IS_MOBILE && (
                  <>
                    <button onClick={() => pickCamera.current?.click()}>
                      <Icon name="camera" size={16} /> Take photo or video
                    </button>
                    <button onClick={() => pickGallery.current?.click()}>
                      <Icon name="photo" size={16} /> From gallery
                    </button>
                  </>
                )}
                <button onClick={addFiles}>
                  <Icon name="upload" size={16} /> {IS_MOBILE ? "From files" : "Add files…"}
                </button>
                {!IS_MOBILE && (
                  <button onClick={addFolders}>
                    <Icon name="folderUp" size={16} /> Add folders…
                  </button>
                )}
                <button onClick={() => newFolder(current)}>
                  <Icon name="folder" size={16} /> New empty folder
                </button>
                <div className="dropdown-note">Saves into “{folderName}”</div>
              </div>
            )}
          </div>
        </header>

        <div className="subbar">
          {searching ? (
            <div className="crumbs">
              <strong>
                {results.length} result{results.length === 1 ? "" : "s"}
              </strong>
              {reading > 0 && (
                <span className="muted" title="Text inside PDFs, Word files and pictures becomes searchable once read">
                  · still reading {reading} file{reading === 1 ? "" : "s"}
                </span>
              )}
              <span className="scope">
                <button className={scopeAll ? "on" : ""} onClick={() => setScopeAll(true)}>
                  Everywhere
                </button>
                <button className={!scopeAll ? "on" : ""} onClick={() => setScopeAll(false)} disabled={!current}>
                  This folder
                </button>
              </span>
            </div>
          ) : view !== "folder" && view !== "todo" && view !== "features" && view !== "reminders" && view !== "notebook" ? (
            <div className="crumbs lib-title">
              <KindBadge kind={view} size={24} />
              <strong>{libLabel}</strong>
              <span className="muted">from every folder · new ones are saved into “{folderName}”</span>
            </div>
          ) : (
            <div className="crumbs">
              <button onClick={() => goTo("")} data-drop="">
                All folders
              </button>
              {crumbs.map((c, i) => (
                <span key={i} className="crumb">
                  <Icon name="chevron" size={13} />
                  <button onClick={() => goTo(crumbs.slice(0, i + 1).join("/"))} data-drop={crumbs.slice(0, i + 1).join("/")}>
                    {c}
                  </button>
                </span>
              ))}
            </div>
          )}
          {shown.length > 0 && !selecting && (
            <button className="select-btn" onClick={() => setSelectMode(true)} title="Pick several items to move or delete (Ctrl+click, Ctrl+A)">
              <Icon name="check" size={14} /> Select
            </button>
          )}
          {view === "folder" && (
            <div className="filters">
              {FILTERS.map((f) => (
                <button key={f.key} className={filter === f.key ? "on" : ""} onClick={() => setFilter(f.key)}>
                  {f.key !== "all" && <KindBadge kind={f.key} size={16} />}
                  {f.label}
                </button>
              ))}
            </div>
          )}
        </div>

        <section className="content">
          {drag && view === "folder" && current && !searching && (
            <div className="drop-out" data-drop={parentOf(current)}>
              <Icon name="folderUp" size={18} /> Drop here to move out of “{folderName}” into “
              {parentOf(current).split("/").pop() || "All folders"}”
            </div>
          )}
          {shown.length === 0 ? (
            <EmptyState
              searching={searching}
              boards={view === "board"}
              onNote={newNote}
              onFiles={addFiles}
              onFolders={addFolders}
              onLink={() => newLink()}
              onBoard={newBoard}
            />
          ) : (
            <div className={`grid ${selecting ? "selecting" : ""}`}>
              {shown.map((it) => (
                <ItemCard
                  key={it.path}
                  item={it}
                  vaultRoot={vault}
                  showFolder={searching || view !== "folder"}
                  onOpen={openTarget}
                  onMenu={(item, x, y) => setMenu({ target: item, x, y })}
                  onDragStart={onItemPointer}
                  onToggleLock={toggleLock}
                  selected={selected.has(it.path)}
                  onSelect={toggleSelect}
                />
              ))}
            </div>
          )}
        </section>
        </>
        )}
      </main>

      {IS_MOBILE && (
        <nav className="bottom-bar">
          <button className={view === "folder" && !current && !page ? "on" : ""} onClick={() => goTo("")}>
            <Icon name="home" size={20} />
            <span>Home</span>
          </button>
          <button onClick={() => setDrawer(true)}>
            <Icon name="folder" size={20} />
            <span>Folders</span>
          </button>
          <button
            onClick={() => {
              if (page) goTo(currentRef.current);
              window.setTimeout(() => searchRef.current?.focus(), 50);
            }}
          >
            <Icon name="search" size={20} />
            <span>Search</span>
          </button>
          <button
            onClick={(e) => {
              e.stopPropagation();
              if (page) goTo(currentRef.current);
              setNewMenu(true);
            }}
          >
            <Icon name="plus" size={20} />
            <span>New</span>
          </button>
        </nav>
      )}

      <input ref={pickFiles} type="file" multiple hidden onChange={(e) => (importPicked(e.target.files), (e.target.value = ""))} />
      <input
        ref={pickGallery}
        type="file"
        accept="image/*,video/*"
        multiple
        hidden
        onChange={(e) => (importPicked(e.target.files), (e.target.value = ""))}
      />
      <input
        ref={pickCamera}
        type="file"
        accept="image/*,video/*"
        capture="environment"
        hidden
        onChange={(e) => (importPicked(e.target.files), (e.target.value = ""))}
      />

      {drag && (
        <div className="drag-ghost" style={{ left: drag.x + 14, top: drag.y + 10 }}>
          {drag.target.kind === "folder" ? <FolderGlyph size={20} path={drag.target.path} /> : <KindBadge kind={drag.target.kind} size={20} />}
          <span className="drag-title">
            {drag.target.title}
            {selected.size > 1 && selected.has(drag.target.path) ? ` + ${selected.size - 1} more` : ""}
          </span>
          <span className={`drag-dest ${drag.dest !== null ? "ok" : ""}`}>
            {drag.place
              ? `${drag.place.where === "before" ? "↑ above" : "↓ below"} ${drag.place.ref.split("/").pop()}`
              : drag.dest !== null
                ? `→ ${drag.dest ? drag.dest.split("/").pop() : "top level"}`
                : "drop on a folder"}
          </span>
        </div>
      )}

      {dragging && (
        <div className="drop-overlay">
          <div>
            <Icon name="upload" size={42} />
            <p>
              {page?.suffix.toLowerCase() === ".note.html"
                ? `Drop files to put them inside “${page.title}”`
                : `Drop files or whole folders to add them to “${folderName}”`}
            </p>
          </div>
        </div>
      )}

      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          target={menu.target}
          onClose={() => setMenu(null)}
          actions={{
            open: () => {
              const t = menu.target;
              if (t.kind === "folder") goTo(t.path);
              else api.getItem(t.path).then(openItem);
            },
            rename: () => rename(menu.target),
            move: () => setModal({ type: "move", targets: [menu.target] }),
            select: () => {
              setSelectMode(true);
              setSelected((s) => new Set([...s, menu.target.path]));
              selectAnchor.current = menu.target.path;
            },
            reveal: () => api.revealItem(menu.target.path),
            external: () => api.openItem(menu.target.path),
            newSub: () => newFolder(menu.target.path),
            logo: () => setModal({ type: "logo", path: menu.target.path, name: menu.target.title }),
            lock: () => toggleLock(menu.target),
            up: () => nudgeFolder(menu.target, -1),
            down: () => nudgeFolder(menu.target, 1),
            remove: () => remove(menu.target),
          }}
        />
      )}

      {viewing && (
        <Viewer
          item={viewing}
          vaultRoot={vault}
          siblings={shown}
          onNavigate={setViewing}
          onClose={() => setViewing(null)}
          onChanged={refresh}
          onMenu={(item, x, y) => setMenu({ target: item, x, y })}
        />
      )}

      {modal?.type === "form" && (
        <FormModal
          title={modal.title}
          fields={modal.fields}
          submitLabel={modal.submitLabel}
          onSubmit={modal.onSubmit}
          onClose={() => setModal(null)}
        />
      )}
      {modal?.type === "confirm" && (
        <ConfirmModal
          title={modal.title}
          message={modal.message}
          confirmLabel={modal.confirmLabel}
          onConfirm={modal.onConfirm}
          onClose={() => setModal(null)}
        />
      )}
      {modal?.type === "move" && (
        <MoveModal
          itemName={modal.targets.length === 1 ? `"${modal.targets[0].title}"` : `${modal.targets.length} items`}
          itemPaths={modal.targets.map((t) => t.path)}
          folders={folders}
          onClose={() => setModal(null)}
          onMove={(dest) => (modal.targets.length === 1 ? moveTo(modal.targets[0], dest) : moveMany(modal.targets, dest))}
        />
      )}
      {modal?.type === "update" &&
        (IS_MOBILE ? <PhoneUpdatePanel onClose={() => setModal(null)} /> : <UpdatePanel onClose={() => setModal(null)} />)}
      {modal?.type === "hotkey" && <HotkeyPanel onClose={() => setModal(null)} onSaved={(m) => notify(m)} />}
      {modal?.type === "appearance" && <AppearancePanel onClose={() => setModal(null)} />}
      {modal?.type === "backup" && <BackupPanel onClose={() => setModal(null)} notify={notify} />}
      {modal?.type === "logo" && <LogoPanel path={modal.path} name={modal.name} onClose={() => setModal(null)} notify={notify} />}
      {due.length > 0 && (
        <div className="reminder-banner" role="alert">
          <Icon name="bell" size={18} />
          <div>
            <b>Reminder: {due[0].title}</b>
            {due[0].message && <span>{due[0].message}</span>}
          </div>
          <button
            className="btn primary"
            onClick={() => {
              const r = due[0];
              setDue((d) => d.slice(1));
              api.getItem(r.path).then(openItem).catch(() => notify(`“${r.title}” is no longer in the vault`, true));
            }}
          >
            Open
          </button>
          <button className="btn ghost" onClick={() => setDue((d) => d.slice(1))}>
            Dismiss{due.length > 1 ? ` (${due.length - 1} more)` : ""}
          </button>
        </div>
      )}
      {modal?.type === "vault" && (
        <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && setModal(null)}>
          <VaultSetup
            current={vault}
            onCancel={() => setModal(null)}
            onDone={(p) => {
              setModal(null);
              setCurrent("");
              setVault(p);
            }}
          />
        </div>
      )}

      {selecting && !page && (
        <div className="select-bar" onClick={(e) => e.stopPropagation()}>
          <strong>{selected.size} selected</strong>
          <button
            className="btn ghost"
            onClick={() => setSelected(selected.size === shown.length ? new Set() : new Set(shown.map((i) => i.path)))}
          >
            {selected.size === shown.length && shown.length > 0 ? "Select none" : "Select all"}
          </button>
          <button className="btn" disabled={!selected.size} onClick={() => setModal({ type: "move", targets: selectedItems })}>
            <Icon name="move" size={15} /> Move to…
          </button>
          <button className="btn danger" disabled={!selected.size} onClick={() => removeMany(selectedItems)}>
            <Icon name="trash" size={15} /> Delete
          </button>
          <button className="icon-btn" onClick={clearSelection} title="Done selecting (Esc)" aria-label="Done selecting">
            <Icon name="close" size={16} />
          </button>
        </div>
      )}

      {toast && <div className={`toast ${toast.error ? "error" : ""}`}>{toast.text}</div>}
    </div>
  );
}

type MenuActions = Record<
  "open" | "rename" | "move" | "reveal" | "external" | "newSub" | "lock" | "up" | "down" | "remove" | "logo" | "select",
  () => void
>;

function MenuItems({ target, actions, onClose }: { target: Target; actions: MenuActions; onClose: () => void }) {
  const isFolder = target.kind === "folder";
  const run = (fn: () => void) => () => {
    onClose();
    fn();
  };
  return (
    <>
      <button onClick={run(actions.open)}>
        <Icon name={isFolder ? "folder" : "external"} size={15} /> Open
      </button>
      {isFolder && (
        <button onClick={run(actions.newSub)}>
          <Icon name="plus" size={15} /> New subfolder
        </button>
      )}
      <button onClick={run(actions.rename)}>
        <Icon name="edit" size={15} /> Rename
      </button>
      {isFolder && (
        <button onClick={run(actions.logo)}>
          <Icon name="star" size={15} /> Folder logo…
        </button>
      )}
      <button onClick={run(actions.move)}>
        <Icon name="move" size={15} /> Move to…
      </button>
      <button onClick={run(actions.select)}>
        <Icon name="check" size={15} /> Select
      </button>
      {isFolder && (
        <div className="menu-pair">
          <button onClick={run(actions.up)} title="Move this folder up in the list">
            <Icon name="up" size={15} /> Move up
          </button>
          <button onClick={run(actions.down)} title="Move this folder down in the list">
            <Icon name="down" size={15} /> Move down
          </button>
        </div>
      )}
      {!IS_MOBILE && (
        <button onClick={run(actions.reveal)}>
          <Icon name="reveal" size={15} /> Show in File Explorer
        </button>
      )}
      {!isFolder && !IS_MOBILE && (
        <button onClick={run(actions.external)}>
          <Icon name="external" size={15} /> Open with default app
        </button>
      )}
      <button onClick={run(actions.lock)} disabled={target.lock_inherited && !target.locked}>
        <Icon name={target.locked ? "unlock" : "lock"} size={15} />
        {target.locked ? "Unlock" : target.lock_inherited ? "Protected by locked folder" : "Lock (prevent deleting)"}
      </button>
      <hr />
      {target.locked || target.lock_inherited ? (
        <button disabled title="Unlock it first">
          <Icon name="lock" size={15} /> Delete (locked)
        </button>
      ) : (
        <button className="danger" onClick={run(actions.remove)}>
          <Icon name="trash" size={15} /> Delete
        </button>
      )}
    </>
  );
}

function ContextMenu({
  x,
  y,
  target,
  actions,
  onClose,
}: {
  x: number;
  y: number;
  target: Target;
  actions: MenuActions;
  onClose: () => void;
}) {
  if (IS_MOBILE) {
    return (
      <>
        <div className="sheet-backdrop" onClick={onClose} />
        <div className="dropdown sheet" onClick={(e) => e.stopPropagation()}>
          <div className="sheet-handle" />
          <div className="sheet-title">{target.title}</div>
          <MenuItems target={target} actions={actions} onClose={onClose} />
        </div>
      </>
    );
  }
  const left = Math.min(x, window.innerWidth - 230);
  const top = Math.min(y, window.innerHeight - 340);
  return (
    <div className="dropdown context" style={{ left, top }} onClick={(e) => e.stopPropagation()}>
      <MenuItems target={target} actions={actions} onClose={onClose} />
    </div>
  );
}

function EmptyState({
  searching,
  boards,
  onNote,
  onFiles,
  onFolders,
  onLink,
  onBoard,
}: {
  searching: boolean;
  boards: boolean;
  onNote: () => void;
  onFiles: () => void;
  onFolders: () => void;
  onLink: () => void;
  onBoard: () => void;
}) {
  if (boards && !searching)
    return (
      <div className="empty">
        <Icon name="board" size={40} />
        <h3>No whiteboards yet</h3>
        <p>Sketch, plan and brainstorm with shapes, text, pens and sticky notes.</p>
        <div className="empty-actions">
          <button className="btn primary" onClick={onBoard}>
            <Icon name="plus" size={15} /> New whiteboard
          </button>
        </div>
      </div>
    );
  if (searching)
    return (
      <div className="empty">
        <Icon name="search" size={40} />
        <h3>Nothing found</h3>
        <p>Try fewer words, or search Everywhere instead of this folder.</p>
      </div>
    );
  return (
    <div className="empty">
      <Icon name="upload" size={40} />
      <h3>This folder is empty</h3>
      <p>Drag files or whole folders here, paste a link or text (Ctrl V), or create something new.</p>
      <div className="empty-actions">
        <button className="btn" onClick={onNote}>
          <Icon name="note" size={15} /> New note
        </button>
        <button className="btn" onClick={onLink}>
          <Icon name="link" size={15} /> Save link
        </button>
        <button className="btn" onClick={onBoard}>
          <Icon name="board" size={15} /> Whiteboard
        </button>
        <button className="btn" onClick={onFiles}>
          <Icon name="upload" size={15} /> Add files
        </button>
        <button className="btn" onClick={onFolders}>
          <Icon name="folderUp" size={15} /> Add folder
        </button>
      </div>
    </div>
  );
}

function VaultSetup({
  current,
  onDone,
  onCancel,
}: {
  current?: string;
  onDone: (path: string) => void;
  onCancel?: () => void;
}) {
  const [path, setPath] = useState(current ?? "");
  const [error, setError] = useState("");
  const onedrive = /onedrive/i.test(path);

  useEffect(() => {
    if (!current) api.defaultVaultPath().then(setPath);
  }, [current]);

  const browse = async () => {
    const picked = await openDialog({ directory: true, title: "Choose vault folder" });
    if (typeof picked === "string") setPath(picked);
  };

  return (
    <div className="setup-card">
      <div className="brand-mark big">
        <Icon name="vault" size={30} />
      </div>
      <h1>{current ? "Change vault" : "Welcome to Vault"}</h1>
      <p className="muted">
        Everything you save lives in one folder on this PC. Folders in the app are real folders on disk, so you can
        always see and back up your files.
      </p>
      <label className="field">
        <span>Vault folder</span>
        <div className="inline">
          <input value={path} onChange={(e) => setPath(e.target.value)} />
          <button className="btn" onClick={browse}>
            Browse…
          </button>
        </div>
      </label>
      {onedrive && <div className="warn">This folder is inside OneDrive, so it will be uploaded to the cloud.</div>}
      {error && <div className="form-error">{error}</div>}
      <div className="form-actions">
        {onCancel && (
          <button className="btn ghost" onClick={onCancel}>
            Cancel
          </button>
        )}
        <button
          className="btn primary"
          onClick={async () => {
            try {
              onDone(await api.setVault(path));
            } catch (err) {
              setError(errText(err));
            }
          }}
        >
          {current ? "Switch" : "Create vault"}
        </button>
      </div>
    </div>
  );
}
