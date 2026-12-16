// UI smoke tests with an in-memory fake vault in place of the Rust backend.
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const platform = vi.hoisted(() => ({ mobile: false }));
vi.mock("./platform", () => ({
  get IS_MOBILE() {
    return platform.mobile;
  },
}));
const imported = vi.hoisted(() => [] as { headers: Record<string, string>; size: number }[]);

type Entry = { kind: string; text?: string };
const fs = new Map<string, Entry>();

function item(path: string) {
  const e = fs.get(path)!;
  const name = path.split("/").pop()!;
  const suffix = name.endsWith(".note.html") ? ".note.html" : name.includes(".") ? name.slice(name.lastIndexOf(".")) : "";
  return {
    name,
    title: suffix ? name.slice(0, -suffix.length) : name,
    suffix,
    path,
    kind: e.kind,
    size: e.text?.length ?? 0,
    modified: Date.now(),
    preview: e.text ?? null,
    url: null,
    subtitle: null,
    locked: false,
    lock_inherited: false,
  };
}
const parent = (p: string) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "");
const children = (folder: string) => [...fs.keys()].filter((p) => parent(p) === folder);
const order = new Map<string, string[]>();
const rank = (parentPath: string, p: string) => {
  const i = (order.get(parentPath) ?? []).indexOf(p.split("/").pop()!);
  return i < 0 ? 1e9 : i;
};
const tree = (folder: string): unknown[] =>
  children(folder)
    .filter((p) => fs.get(p)!.kind === "folder")
    .sort((a, b) => rank(folder, a) - rank(folder, b) || a.localeCompare(b))
    .map((p) => ({ name: p.split("/").pop(), path: p, locked: false, children: tree(p) }));

const handlers: Record<string, (a: any) => unknown> = {
  get_vault: () => "C:\\Vault",
  list_folders: () => tree(""),
  list_items: (a) => children(a.folder).map(item),
  get_item: (a) => item(a.path),
  read_text: (a) => fs.get(a.path)?.text ?? "",
  write_text: (a) => void (fs.get(a.path)!.text = a.content),
  search: () => [],
  set_folder_order: (a) => void order.set(a.parent, a.names),
  update_status: () => ({ version: "0.0.0", project_dir: "", project_found: false, changes_pending: false, phase: "idle", installer: null, log: [], started_ms: 0 }),
  move_entry: (a) => {
    const name = a.path.split("/").pop();
    const dest = (a.destFolder ? a.destFolder + "/" : "") + name;
    fs.set(dest, fs.get(a.path)!);
    fs.delete(a.path);
    return dest;
  },
  delete_entry: (a) => void fs.delete(a.path),
  create_note: (a) => {
    const p = (a.folder ? a.folder + "/" : "") + a.title + ".note.html";
    fs.set(p, { kind: "note", text: "" });
    return p;
  },
};

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async (cmd: string, args: unknown, opts?: { headers: Record<string, string> }) => {
    if (cmd === "import_bytes") {
      imported.push({ headers: opts!.headers, size: (args as Uint8Array).length });
      const p = decodeURIComponent(opts!.headers["x-folder"]) + "/" + decodeURIComponent(opts!.headers["x-name"]);
      fs.set(p, { kind: "photo" });
      return p;
    }
    const h = handlers[cmd];
    if (!h) throw new Error(`unmocked command ${cmd}`);
    return h(args);
  }),
  convertFileSrc: (p: string) => `asset://${p}`,
}));
vi.mock("@tauri-apps/api/webview", () => ({
  getCurrentWebview: () => ({ onDragDropEvent: async () => () => {} }),
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: async () => () => {} }));
vi.mock("@tauri-apps/api/app", () => ({
  onBackButtonPress: async () => ({ unregister() {} }),
  getVersion: async () => "0.1.2",
}));

// jsdom gaps that ProseMirror / layout code touch.
beforeEach(() => {
  platform.mobile = false;
  imported.length = 0;
  fs.clear();
  order.clear();
  fs.set("Inbox", { kind: "folder" });
  fs.set("Inbox/Trip.note.html", { kind: "note", text: '<meta charset="utf-8"><p>hello</p>' });
  localStorage.clear();
  const rect = { x: 0, y: 0, top: 0, left: 0, bottom: 0, right: 0, width: 0, height: 0, toJSON() {} };
  Range.prototype.getBoundingClientRect = () => rect as DOMRect;
  Range.prototype.getClientRects = () => ({ length: 0, item: () => null, [Symbol.iterator]: [][Symbol.iterator] }) as any;
  document.elementFromPoint = () => null;
  (globalThis as any).ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});
afterEach(cleanup);

async function renderApp() {
  const errors: unknown[] = [];
  const spy = vi.spyOn(console, "error").mockImplementation((...a) => void errors.push(a));
  const { default: App } = await import("./App");
  render(<App />);
  return { errors, spy };
}

describe("notes", () => {
  it("opens a note as an editable page and keeps the sidebar", async () => {
    const { errors } = await renderApp();
    fireEvent.click(await screen.findByText("Inbox", { selector: ".card-title" }));
    fireEvent.click(await screen.findByText("Trip", { selector: ".card-title" }));

    const title = await screen.findByDisplayValue("Trip");
    expect(title).toBeTruthy();
    await waitFor(() => expect(document.querySelector(".tiptap")).toBeTruthy());
    const ed = document.querySelector(".tiptap") as HTMLElement;
    expect(ed.getAttribute("contenteditable")).toBe("true");
    expect(ed.textContent).toContain("hello");
    // Sidebar still there
    expect(document.querySelector(".sidebar")).toBeTruthy();
    expect(errors.filter((e) => String(e).includes("Error"))).toEqual([]);
  });

  it("creates a new note and opens it", async () => {
    await renderApp();
    await screen.findByText("Inbox", { selector: ".card-title" });
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "n", ctrlKey: true }));
    });
    const input = await screen.findByPlaceholderText("Untitled");
    fireEvent.change(input, { target: { value: "Fresh" } });
    fireEvent.click(screen.getByText("Create"));
    await screen.findByDisplayValue("Fresh");
    await waitFor(() => expect(document.querySelector(".tiptap[contenteditable=true]")).toBeTruthy());
  });
});

describe("navigation", () => {
  const crumbText = () => document.querySelector(".subbar .crumbs")?.textContent ?? "";

  it("goes in, back, forward and up", async () => {
    fs.set("Inbox/Deep", { kind: "folder" });
    await renderApp();
    fireEvent.click(await screen.findByText("Inbox", { selector: ".card-title" }));
    fireEvent.click(await screen.findByText("Deep", { selector: ".card-title" }));
    await waitFor(() => expect(crumbText()).toContain("Deep"));

    fireEvent.click(screen.getByTitle("Back (Alt+←)"));
    await waitFor(() => expect(crumbText()).not.toContain("Deep"));
    expect(crumbText()).toContain("Inbox");

    fireEvent.click(screen.getByTitle("Forward (Alt+→)"));
    await waitFor(() => expect(crumbText()).toContain("Deep"));

    fireEvent.click(screen.getByTitle("Up to the parent folder (Backspace)"));
    await waitFor(() => expect(crumbText()).not.toContain("Deep"));

    fireEvent.keyDown(window, { key: "Backspace" });
    await waitFor(() => expect(crumbText()).not.toContain("Inbox"));

    fireEvent.keyDown(window, { key: "ArrowLeft", altKey: true });
    await waitFor(() => expect(crumbText()).toContain("Inbox"));
  });

  it("returns from a note to the folder with Back", async () => {
    await renderApp();
    fireEvent.click(await screen.findByText("Inbox", { selector: ".card-title" }));
    fireEvent.click(await screen.findByText("Trip", { selector: ".card-title" }));
    await screen.findByDisplayValue("Trip");
    fireEvent.click(screen.getByTitle("Back (Alt+←)"));
    await screen.findByText("Trip", { selector: ".card-title" });
    expect(crumbText()).toContain("Inbox");
  });
});

describe("folder order", () => {
  it("moves a folder down with the menu", async () => {
    fs.set("Alpha", { kind: "folder" });
    fs.set("Beta", { kind: "folder" });
    await renderApp();
    const names = () => [...document.querySelectorAll(".sidebar .tree .tree-name")].map((n) => n.textContent);
    await waitFor(() => expect(names()).toEqual(["Alpha", "Beta", "Inbox"]));
    fireEvent.contextMenu(screen.getByText("Alpha", { selector: ".tree-name" }));
    fireEvent.click(await screen.findByText("Move down"));
    await waitFor(() => expect(names()).toEqual(["Beta", "Alpha", "Inbox"]));
  });
});

describe("multi-select", () => {
  beforeEach(() => {
    fs.set("Inbox/Two.note.html", { kind: "note", text: "" });
    fs.set("Inbox/Three.note.html", { kind: "note", text: "" });
    fs.set("Archive", { kind: "folder" });
  });
  const card = (t: string) => screen.getByText(t, { selector: ".card-title" }).closest(".card")!;

  it("ctrl+click and shift+click select, then moves them together", async () => {
    await renderApp();
    fireEvent.click(await screen.findByText("Inbox", { selector: ".card-title" }));
    await screen.findByText("Trip", { selector: ".card-title" });
    const titles = [...document.querySelectorAll(".grid .card-title")].map((n) => n.textContent!);
    fireEvent.click(card(titles[0]), { ctrlKey: true });
    fireEvent.click(card(titles[2]), { shiftKey: true });
    await screen.findByText("3 selected");
    fireEvent.click(screen.getByText("Move to…"));
    fireEvent.click(await screen.findByText("Archive", { selector: ".folder-pick-row" }));
    await waitFor(() => expect(children("Archive").length).toBe(3));
    expect(children("Inbox")).toEqual([]);
  });

  it("selects all with Ctrl+A and deletes them", async () => {
    await renderApp();
    fireEvent.click(await screen.findByText("Inbox", { selector: ".card-title" }));
    await screen.findByText("Trip", { selector: ".card-title" });
    fireEvent.keyDown(window, { key: "a", ctrlKey: true });
    await screen.findByText("3 selected");
    fireEvent.click(screen.getByText("Delete", { selector: ".select-bar button" }));
    fireEvent.click(await screen.findByText("Delete", { selector: ".modal button" }));
    await waitFor(() => expect(children("Inbox")).toEqual([]));
  });

  it("a plain click opens when nothing is selected", async () => {
    await renderApp();
    fireEvent.click(await screen.findByText("Inbox", { selector: ".card-title" }));
    fireEvent.click(await screen.findByText("Trip", { selector: ".card-title" }));
    await screen.findByDisplayValue("Trip");
  });
});

describe("phone layout", () => {
  it("has a bottom bar and saves a photo from the gallery into the open folder", async () => {
    platform.mobile = true;
    await renderApp();
    const bar = await waitFor(() => {
      const b = document.querySelector(".bottom-bar");
      expect(b).not.toBeNull();
      return b as HTMLElement;
    });
    fireEvent.click((await screen.findAllByText("Inbox"))[0]);
    await screen.findAllByText("Trip");

    fireEvent.click(Array.from(bar.querySelectorAll("button")).find((b) => b.textContent === "New")!);
    expect(await screen.findByText("From gallery")).toBeTruthy();
    expect(screen.queryByText("Add folders…")).toBeNull();

    const input = document.querySelector('input[type=file][accept="image/*,video/*"]:not([capture])') as HTMLInputElement;
    const file = new File([new Uint8Array(1234)], "café pic.jpg", { type: "image/jpeg" });
    if (!file.arrayBuffer) (file as any).arrayBuffer = () => new Response(file).arrayBuffer();
    await act(async () => {
      fireEvent.change(input, { target: { files: [file] } });
    });
    await waitFor(() => expect(imported.length).toBe(1));
    expect(decodeURIComponent(imported[0].headers["x-folder"])).toBe("Inbox");
    expect(decodeURIComponent(imported[0].headers["x-name"])).toBe("café pic.jpg");
    expect(imported[0].size).toBe(1234);
    expect(await screen.findByText(/Saved 1 item/)).toBeTruthy();
  });
});
