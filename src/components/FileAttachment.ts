import { Node, mergeAttributes } from "@tiptap/core";
import { formatSize, type Attachment } from "../api";

/**
 * A file inside a note: shown as a card (type, name, size); clicking it opens the file.
 * Saved in the note's HTML as <div data-file="…" data-name="…" data-size="…">.
 * The file itself lives in the vault's hidden `.vault/attachments` folder.
 */
export const FileAttachment = Node.create({
  name: "fileAttachment",
  group: "block",
  atom: true,
  selectable: true,
  draggable: true,

  addAttributes() {
    return {
      path: {
        default: "",
        parseHTML: (el: HTMLElement) => el.getAttribute("data-file") ?? "",
        renderHTML: (a: Record<string, unknown>) => ({ "data-file": a.path }),
      },
      name: {
        default: "file",
        parseHTML: (el: HTMLElement) => el.getAttribute("data-name") ?? "file",
        renderHTML: (a: Record<string, unknown>) => ({ "data-name": a.name }),
      },
      size: {
        default: 0,
        parseHTML: (el: HTMLElement) => Number(el.getAttribute("data-size")) || 0,
        renderHTML: (a: Record<string, unknown>) => ({ "data-size": String(a.size) }),
      },
    };
  },

  parseHTML() {
    return [{ tag: "div[data-file]" }];
  },

  renderText({ node }) {
    return `[${node.attrs.name}]`;
  },

  renderHTML({ node, HTMLAttributes }) {
    const name = String(node.attrs.name);
    const dot = name.lastIndexOf(".");
    const ext = dot > 0 && name.length - dot <= 6 ? name.slice(dot + 1).toUpperCase() : "FILE";
    return [
      "div",
      mergeAttributes(HTMLAttributes, { class: "file-att", title: "Click to open · Ctrl+click to show in File Explorer" }),
      ["span", { class: "file-att-ext" }, ext],
      ["span", { class: "file-att-name" }, name],
      ["span", { class: "file-att-size" }, formatSize(Number(node.attrs.size) || 0)],
    ];
  },
});

export const attachmentNodes = (files: Attachment[]) =>
  files.map((f) => ({ type: "fileAttachment", attrs: { path: f.path, name: f.name, size: f.size } }));
