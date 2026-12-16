import { useSyncExternalStore } from "react";
import { api, fileUrl } from "./api";

/** Folder logos (folder path -> "emoji:…" | "img:<vault path>"), shared by every place that draws a folder. */
let icons: Record<string, string> = {};
let root = "";
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());

export async function loadFolderIcons() {
  try {
    const [map, vault] = await Promise.all([api.getFolderIcons(), api.getVault()]);
    icons = map ?? {};
    root = vault ?? "";
  } catch {
    icons = {};
  }
  emit();
}

export async function setFolderIcon(path: string, icon: string | null) {
  await api.setFolderIcon(path, icon);
  await loadFolderIcons();
}

const subscribe = (f: () => void) => (subs.add(f), () => void subs.delete(f));

export type FolderLogo = { emoji: string } | { src: string } | null;

/** The logo of one folder, or null for the standard folder picture. */
export function useFolderLogo(path?: string): FolderLogo {
  const raw = useSyncExternalStore(subscribe, () => (path ? icons[path] : undefined));
  return parseLogo(raw);
}

export function parseLogo(raw?: string): FolderLogo {
  if (!raw) return null;
  if (raw.startsWith("emoji:")) return { emoji: raw.slice(6) };
  if (raw.startsWith("img:") && root) return { src: fileUrl(root, raw.slice(4)) };
  return null;
}
