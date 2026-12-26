import { invoke, convertFileSrc } from "@tauri-apps/api/core";

export type Kind = "folder" | "note" | "message" | "link" | "photo" | "video" | "audio" | "doc" | "board" | "notebook";

export interface Item {
  name: string;
  title: string;
  suffix: string;
  path: string;
  kind: Kind;
  size: number;
  modified: number;
  preview: string | null;
  url: string | null;
  subtitle: string | null;
  /** A colour that goes with the item (a notebook's cover). */
  accent?: string | null;
  /** Protected from deletion. */
  locked: boolean;
  /** Not locked itself, but inside a locked folder (so also protected). */
  lock_inherited: boolean;
}

export interface FolderNode {
  name: string;
  path: string;
  locked: boolean;
  children: FolderNode[];
}

/** A file put inside a note; `path` is vault-relative (under .vault/attachments). */
export interface Attachment {
  path: string;
  name: string;
  size: number;
}

export interface Version {
  id: number;
  size: number;
}
export interface Reminder {
  id: number;
  path: string;
  title: string;
  at: number;
  message: string;
}
export interface BackupInfo {
  dir: string;
  backups: string[];
  running: boolean;
}

export type HotkeyAction = "open" | "draw" | "snip";

export const api = {
  getVault: () => invoke<string | null>("get_vault"),
  defaultVaultPath: () => invoke<string>("default_vault_path"),
  setVault: (path: string) => invoke<string>("set_vault", { path }),
  listFolders: () => invoke<FolderNode[]>("list_folders"),
  listItems: (folder: string) => invoke<Item[]>("list_items", { folder }),
  getItem: (path: string) => invoke<Item>("get_item", { path }),
  setFolderOrder: (parent: string, names: string[]) => invoke<void>("set_folder_order", { parent, names }),
  setLock: (path: string, locked: boolean) => invoke<void>("set_lock", { path, locked }),
  createFolder: (parent: string, name: string) => invoke<string>("create_folder", { parent, name }),
  rename: (path: string, newTitle: string) => invoke<string>("rename_entry", { path, newTitle }),
  remove: (path: string) => invoke<void>("delete_entry", { path }),
  move: (path: string, destFolder: string) => invoke<string>("move_entry", { path, destFolder }),
  createNote: (folder: string, title: string) => invoke<string>("create_note", { folder, title }),
  createBoard: (folder: string, title: string) => invoke<string>("create_board", { folder, title }),
  createNotebook: (folder: string, title: string, content: string) => invoke<string>("create_notebook", { folder, title, content }),
  readText: (path: string) => invoke<string>("read_text", { path }),
  writeText: (path: string, content: string) => invoke<void>("write_text", { path, content }),
  saveLink: (folder: string, url: string, title: string) => invoke<string>("save_link", { folder, url, title }),
  updateLink: (path: string, url: string) => invoke<void>("update_link", { path, url }),
  saveMessage: (m: { folder: string; title: string; sender: string; source: string; date: string; text: string }) =>
    invoke<string>("save_message", m),
  importFiles: (folder: string, paths: string[]) =>
    invoke<{ imported: number; errors: string[] }>("import_files", { folder, paths }),
  absPath: (path: string) => invoke<string>("abs_path", { path }),
  openItem: (path: string) => invoke<void>("open_item", { path }),
  revealItem: (path: string) => invoke<void>("reveal_item", { path }),
  openUrl: (url: string) => invoke<void>("open_url", { url }),
  attachFiles: (paths: string[]) => invoke<Attachment[]>("attach_files", { paths }),
  getHotkey: () => invoke<string>("get_hotkey"),
  setHotkey: (hotkey: string) => invoke<void>("set_hotkey", { hotkey }),
  getHotkeys: () => invoke<Record<HotkeyAction, string>>("get_hotkeys"),
  setActionHotkey: (action: HotkeyAction, hotkey: string) => invoke<void>("set_action_hotkey", { action, hotkey }),
  getBackground: () => invoke<boolean>("get_background"),
  getFolderIcons: () => invoke<Record<string, string>>("get_folder_icons"),
  setFolderIcon: (path: string, icon: string | null) => invoke<void>("set_folder_icon", { path, icon }),
  noteVersions: (path: string) => invoke<Version[]>("note_versions", { path }),
  readVersion: (path: string, id: number) => invoke<string>("read_version", { path, id }),
  restoreVersion: (path: string, id: number) => invoke<void>("restore_version", { path, id }),
  /** Files still waiting to be read for search (PDFs, Office files, pictures). */
  searchStatus: () => invoke<number>("search_status"),
  listReminders: (path?: string) => invoke<Reminder[]>("list_reminders", { path: path ?? null }),
  addReminder: (path: string, at: number, message: string) => invoke<void>("add_reminder", { path, at, message }),
  deleteReminder: (id: number) => invoke<void>("delete_reminder", { id }),
  backupInfo: () => invoke<BackupInfo>("backup_info"),
  /** Returns the new backup folder's name, or null when nothing changed since the last backup. */
  backupNow: () => invoke<string | null>("backup_now"),
  openBackupFolder: () => invoke<void>("open_backup_folder"),
  setBackground: (on: boolean) => invoke<void>("set_background", { on }),
  /** Puts text, formatted HTML and the note's files on the clipboard together. Returns the file count. */
  copyNote: (args: { text: string; html: string; files: string[]; images: { name: string; data: string }[] }) =>
    invoke<number>("copy_note", args),
  search: (query: string, folder?: string) => invoke<Item[]>("search", { query, folder: folder ?? null }),
};

/** Turn a vault-relative path into a URL the webview can load (images, video, pdf). */
export function fileUrl(vaultRoot: string, rel: string): string {
  const sep = vaultRoot.includes("\\") ? "\\" : "/";
  return convertFileSrc(vaultRoot + sep + rel.split("/").join(sep));
}

export function parentOf(path: string): string {
  const i = path.lastIndexOf("/");
  return i < 0 ? "" : path.slice(0, i);
}

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let v = bytes / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(v < 10 ? 1 : 0)} ${units[i]}`;
}

export function formatDate(ms: number): string {
  const d = new Date(ms);
  const now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  if (sameDay) return d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  return d.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: d.getFullYear() === now.getFullYear() ? undefined : "numeric",
  });
}

export function errText(err: unknown): string {
  return typeof err === "string" ? err : err instanceof Error ? err.message : JSON.stringify(err);
}

// Open editors register their "save now" function so renames/moves/deletes can flush unsaved
// changes first (otherwise a late autosave could recreate the file at its old path).
const flushers = new Set<() => Promise<void>>();
export function registerFlush(fn: () => Promise<void>): () => void {
  flushers.add(fn);
  return () => void flushers.delete(fn);
}
export async function flushAll(): Promise<void> {
  await Promise.all([...flushers].map((f) => f().catch(() => {})));
}

export interface UpdateStatus {
  version: string;
  project_dir: string;
  project_found: boolean;
  changes_pending: boolean;
  phase: "idle" | "building" | "ready" | "failed";
  installer: string | null;
  log: string[];
  started_ms: number;
  android_ready: boolean;
  phone_apk: string | null;
}

export const updates = {
  status: () => invoke<UpdateStatus>("update_status"),
  start: (android: boolean) => invoke<void>("start_update", { android }),
  revealPhoneApk: () => invoke<void>("reveal_phone_apk"),
  install: () => invoke<void>("install_update"),
};

/**
 * Saves a picked/captured file (phone gallery, camera, file picker) into `folder`.
 * Sent in 8 MB pieces so large videos don't need to fit in one message.
 */
export async function importBlob(folder: string | null, file: File): Promise<string> {
  const CHUNK = 8 * 1024 * 1024;
  let path = "";
  for (let off = 0; off < Math.max(file.size, 1); off += CHUNK) {
    const bytes = new Uint8Array(await file.slice(off, off + CHUNK).arrayBuffer());
    const where: Record<string, string> = folder === null ? { "x-attach": "1" } : { "x-folder": encodeURIComponent(folder) };
    const headers: Record<string, string> = path
      ? { "x-append-to": encodeURIComponent(path) }
      : { ...where, "x-name": encodeURIComponent(file.name || "file") };
    path = await invoke<string>("import_bytes", bytes, { headers });
  }
  return path;
}

/** Saves a picked file as a note attachment (folder `null` = the hidden attachments area). */
export async function attachBlob(file: File): Promise<Attachment> {
  return { path: await importBlob(null, file), name: file.name || "file", size: file.size };
}

// While a note is open it takes files dropped on the window (they go inside the note
// instead of into the folder).
let dropTarget: ((paths: string[]) => void) | null = null;
export function registerDropTarget(fn: (paths: string[]) => void): () => void {
  dropTarget = fn;
  return () => {
    if (dropTarget === fn) dropTarget = null;
  };
}
export function getDropTarget() {
  return dropTarget;
}

export const trash = {
  info: () => invoke<{ count: number; bytes: number }>("trash_info"),
  empty: () => invoke<void>("empty_trash"),
};

export const phone = {
  quit: () => invoke<void>("quit_app"),
};

