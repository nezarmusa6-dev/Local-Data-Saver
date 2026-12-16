import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from "react";
import { EditorContent, useEditor, type Editor } from "@tiptap/react";
import { BubbleMenu } from "@tiptap/react/menus";
import StarterKit from "@tiptap/starter-kit";
import { TextStyleKit } from "@tiptap/extension-text-style";
import Highlight from "@tiptap/extension-highlight";
import TextAlign from "@tiptap/extension-text-align";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import { TableKit } from "@tiptap/extension-table";
import { Details, DetailsContent, DetailsSummary } from "@tiptap/extension-details";
import { CharacterCount, Placeholder } from "@tiptap/extensions";
import Image from "@tiptap/extension-image";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { api, attachBlob, errText, registerDropTarget, registerFlush, type Attachment } from "../api";
import { IS_MOBILE } from "../platform";
import { attachmentNodes, FileAttachment } from "./FileAttachment";
import { createSlashCommand, type SlashActions } from "./SlashMenu";
import { Icon } from "../icons";
import { InkAnchors, InkBar, InkLayer, inkComment, splitInk, PEN_COLORS, HL_COLORS, type Stroke, type Tool } from "./Ink";

const DrawModal = lazy(() => import("./Draw").then((m) => ({ default: m.DrawModal })));

/** Image node that can also carry an editable drawing scene (data-drawing). */
const DrawingImage = Image.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      drawing: {
        default: null,
        parseHTML: (el: HTMLElement) => el.getAttribute("data-drawing"),
        renderHTML: (attrs: Record<string, unknown>) => (attrs.drawing ? { "data-drawing": attrs.drawing } : {}),
      },
    };
  },
});

const FONTS = [
  { label: "Default", value: "" },
  { label: "Sans", value: "Segoe UI, sans-serif" },
  { label: "Serif", value: "Georgia, serif" },
  { label: "Classic", value: "Times New Roman, serif" },
  { label: "Mono", value: "Consolas, monospace" },
  { label: "Handwriting", value: "Segoe Print, cursive" },
  { label: "Marker", value: "Ink Free, cursive" },
  { label: "Rounded", value: "Comic Sans MS, cursive" },
  { label: "Bold display", value: "Impact, sans-serif" },
];
const SIZES = ["", "12px", "14px", "16px", "18px", "20px", "24px", "28px", "32px", "40px", "48px", "64px"];
const TEXT_COLORS = ["#e7e9ee", "#9aa4b6", "#f06272", "#ff9f5a", "#f2c94c", "#4fd1a1", "#5aa9ff", "#7c8cff", "#b18cff", "#f78fb3"];
const HIGHLIGHTS = ["#fff17666", "#ffb86b66", "#ff7a8a66", "#7ef0b866", "#7cc4ff66", "#c3a2ff66"];

const META = '<meta charset="utf-8">';

// Must be a stable reference: BubbleMenu re-registers its plugin whenever this prop changes, which
// dispatches a transaction, which re-renders the editor (shouldRerenderOnTransaction) — an endless loop.
const showBubble = ({ editor, state }: { editor: Editor; state: { selection: { empty: boolean } } }) =>
  !state.selection.empty && !editor.isActive("image") && !editor.isActive("codeBlock") && editor.isEditable;
const stripMeta = (html: string) => html.replace(/^\s*<meta charset="utf-8">\s*/i, "");

function Btn({
  on,
  title,
  onClick,
  children,
  disabled,
}: {
  on?: boolean;
  title: string;
  onClick: () => void;
  children: ReactNode;
  disabled?: boolean;
}) {
  return (
    <button
      className={`tb ${on ? "on" : ""}`}
      title={title}
      disabled={disabled}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

function Swatches({
  icon,
  title,
  colors,
  current,
  onPick,
  onClear,
}: {
  icon: string;
  title: string;
  colors: string[];
  current?: string;
  onPick: (c: string) => void;
  onClear: () => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="tb-pop-wrap">
      <button
        className="tb"
        title={title}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => setOpen(!open)}
      >
        <Icon name={icon} size={16} />
        <span className="tb-swatch-bar" style={{ background: current || "transparent" }} />
      </button>
      {open && (
        <div className="tb-pop" onMouseLeave={() => setOpen(false)}>
          {colors.map((c) => (
            <button
              key={c}
              className="swatch"
              style={{ background: c }}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                onPick(c);
                setOpen(false);
              }}
            />
          ))}
          <button
            className="swatch none"
            title="None"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              onClear();
              setOpen(false);
            }}
          >
            <Icon name="close" size={12} />
          </button>
        </div>
      )}
    </div>
  );
}

/** Copy button with two choices: plain text only, or the whole note with its pictures and files. */
function CopyMenu({ onCopy }: { onCopy: (all: boolean) => void }) {
  const [open, setOpen] = useState(false);
  const pick = (all: boolean) => {
    setOpen(false);
    onCopy(all);
  };
  return (
    <div className="tb-pop-wrap">
      <Btn title="Copy the whole note" on={open} onClick={() => setOpen(!open)}>
        <Icon name="copy" size={16} />
        <span className="tb-label">Copy</span>
      </Btn>
      {open && (
        <div className="tb-pop tb-menu" onMouseLeave={() => setOpen(false)}>
          <button onMouseDown={(e) => e.preventDefault()} onClick={() => pick(false)}>
            <b>Text only</b>
            <span>Just the words, no formatting</span>
          </button>
          {!IS_MOBILE && (
            <button onMouseDown={(e) => e.preventDefault()} onClick={() => pick(true)}>
              <b>Everything</b>
              <span>Text, formatting, pictures, videos and files</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function Toolbar({
  editor,
  onDraw,
  onImage,
  onFile,
  onCopy,
  inking,
  onInk,
}: {
  editor: Editor;
  onDraw: (edit: boolean) => void;
  onImage: () => void;
  onFile: () => void;
  onCopy: (all: boolean) => void;
  inking: boolean;
  onInk: () => void;
}) {
  const c = () => editor.chain().focus();
  const ts = editor.getAttributes("textStyle");
  const block = editor.isActive("heading", { level: 1 })
    ? "h1"
    : editor.isActive("heading", { level: 2 })
      ? "h2"
      : editor.isActive("heading", { level: 3 })
        ? "h3"
        : "p";
  const drawingSelected = editor.isActive("image") && !!editor.getAttributes("image").drawing;

  return (
    <div className="toolbar" onMouseDown={(e) => (e.target as HTMLElement).tagName !== "SELECT" && e.preventDefault()}>
      <Btn title="Undo (Ctrl Z)" onClick={() => c().undo().run()} disabled={!editor.can().undo()}>
        <Icon name="undo" size={16} />
      </Btn>
      <Btn title="Redo (Ctrl Y)" onClick={() => c().redo().run()} disabled={!editor.can().redo()}>
        <Icon name="redo" size={16} />
      </Btn>
      <span className="tb-sep" />

      <select
        className="tb-select"
        title="Text style"
        value={block}
        onChange={(e) => {
          const v = e.target.value;
          if (v === "p") c().setParagraph().run();
          else c().setHeading({ level: Number(v[1]) as 1 | 2 | 3 }).run();
        }}
      >
        <option value="p">Normal text</option>
        <option value="h1">Title</option>
        <option value="h2">Heading</option>
        <option value="h3">Subheading</option>
      </select>
      <select
        className="tb-select"
        title="Font"
        value={ts.fontFamily ?? ""}
        onChange={(e) => (e.target.value ? c().setFontFamily(e.target.value).run() : c().unsetFontFamily().run())}
      >
        {FONTS.map((f) => (
          <option key={f.label} value={f.value} style={{ fontFamily: f.value || undefined }}>
            {f.label}
          </option>
        ))}
      </select>
      <select
        className="tb-select narrow"
        title="Font size"
        value={ts.fontSize ?? ""}
        onChange={(e) => (e.target.value ? c().setFontSize(e.target.value).run() : c().unsetFontSize().run())}
      >
        {SIZES.map((s) => (
          <option key={s} value={s}>
            {s ? s.replace("px", "") : "Size"}
          </option>
        ))}
      </select>
      <span className="tb-sep" />

      <Btn title="Bold (Ctrl B)" on={editor.isActive("bold")} onClick={() => c().toggleBold().run()}>
        <b>B</b>
      </Btn>
      <Btn title="Italic (Ctrl I)" on={editor.isActive("italic")} onClick={() => c().toggleItalic().run()}>
        <i>I</i>
      </Btn>
      <Btn title="Underline (Ctrl U)" on={editor.isActive("underline")} onClick={() => c().toggleUnderline().run()}>
        <u>U</u>
      </Btn>
      <Btn title="Strikethrough" on={editor.isActive("strike")} onClick={() => c().toggleStrike().run()}>
        <s>S</s>
      </Btn>
      <Swatches
        icon="color"
        title="Text color"
        colors={TEXT_COLORS}
        current={ts.color}
        onPick={(col) => c().setColor(col).run()}
        onClear={() => c().unsetColor().run()}
      />
      <Swatches
        icon="highlight"
        title="Highlighter"
        colors={HIGHLIGHTS}
        current={editor.getAttributes("highlight").color}
        onPick={(col) => c().setHighlight({ color: col }).run()}
        onClear={() => c().unsetHighlight().run()}
      />
      <span className="tb-sep" />

      <Btn title="Align left" on={editor.isActive({ textAlign: "left" })} onClick={() => c().setTextAlign("left").run()}>
        <Icon name="alignLeft" size={16} />
      </Btn>
      <Btn title="Align center" on={editor.isActive({ textAlign: "center" })} onClick={() => c().setTextAlign("center").run()}>
        <Icon name="alignCenter" size={16} />
      </Btn>
      <Btn title="Align right" on={editor.isActive({ textAlign: "right" })} onClick={() => c().setTextAlign("right").run()}>
        <Icon name="alignRight" size={16} />
      </Btn>
      <span className="tb-sep" />

      <Btn title="Bullet list" on={editor.isActive("bulletList")} onClick={() => c().toggleBulletList().run()}>
        <Icon name="ul" size={16} />
      </Btn>
      <Btn title="Numbered list" on={editor.isActive("orderedList")} onClick={() => c().toggleOrderedList().run()}>
        <Icon name="ol" size={16} />
      </Btn>
      <Btn title="Checklist" on={editor.isActive("taskList")} onClick={() => c().toggleTaskList().run()}>
        <Icon name="check" size={16} />
      </Btn>
      <span className="tb-sep" />

      <Btn title="Collapsible section" on={editor.isActive("details")} onClick={() => c().setDetails().run()}>
        <Icon name="section" size={16} />
      </Btn>
      <Btn title="Quote" on={editor.isActive("blockquote")} onClick={() => c().toggleBlockquote().run()}>
        <Icon name="quote" size={16} />
      </Btn>
      <Btn title="Code block" on={editor.isActive("codeBlock")} onClick={() => c().toggleCodeBlock().run()}>
        <Icon name="code" size={16} />
      </Btn>
      <Btn title="Divider" onClick={() => c().setHorizontalRule().run()}>
        <Icon name="hr" size={16} />
      </Btn>
      <Btn title="Table" onClick={() => c().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()}>
        <Icon name="table" size={16} />
      </Btn>
      <Btn
        title="Link"
        on={editor.isActive("link")}
        onClick={() => {
          if (editor.isActive("link")) return void c().unsetLink().run();
          const url = window.prompt("Link URL");
          if (url) c().setLink({ href: url.includes("://") ? url : `https://${url}` }).run();
        }}
      >
        <Icon name="link" size={16} />
      </Btn>
      <span className="tb-sep" />

      <Btn title="Insert picture" onClick={onImage}>
        <Icon name="image" size={16} />
      </Btn>
      <Btn title="Attach a file (or drop files onto the note)" onClick={onFile}>
        <Icon name="paperclip" size={16} />
      </Btn>
      <Btn title="Draw and highlight on top of the note (pen, highlighter, eraser)" on={inking} onClick={onInk}>
        <Icon name="pen" size={16} />
        <span className="tb-label">Draw</span>
      </Btn>
      <Btn
        title={drawingSelected ? "Edit this sketch" : "Insert a sketch as a picture"}
        on={drawingSelected}
        onClick={() => onDraw(drawingSelected)}
      >
        <Icon name="board" size={16} />
        <span className="tb-label">{drawingSelected ? "Edit sketch" : "Sketch"}</span>
      </Btn>
      <Btn title="Clear formatting" onClick={() => c().unsetAllMarks().clearNodes().run()}>
        <Icon name="eraser" size={16} />
      </Btn>
      <span className="tb-sep" />
      <CopyMenu onCopy={onCopy} />

      {editor.isActive("table") && (
        <div className="toolbar-sub">
          <span className="muted">Table:</span>
          <button onClick={() => c().addRowAfter().run()}>+ Row</button>
          <button onClick={() => c().addColumnAfter().run()}>+ Column</button>
          <button onClick={() => c().deleteRow().run()}>− Row</button>
          <button onClick={() => c().deleteColumn().run()}>− Column</button>
          <button onClick={() => c().toggleHeaderRow().run()}>Header row</button>
          <button className="danger" onClick={() => c().deleteTable().run()}>
            Delete table
          </button>
        </div>
      )}
    </div>
  );
}

function EditorInner({
  path,
  initial,
  onSaved,
  header,
}: {
  path: string;
  initial: string;
  onSaved: () => void;
  header?: ReactNode;
}) {
  const [status, setStatus] = useState<"saved" | "saving" | "dirty" | "error">("saved");
  const [draw, setDraw] = useState<{ scene: string | null; pos: number | null } | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const dirty = useRef(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const attachInput = useRef<HTMLInputElement>(null);
  const [attachMsg, setAttachMsg] = useState<{ text: string; error?: boolean } | null>(null);
  const onSavedRef = useRef(onSaved);
  onSavedRef.current = onSaved;
  const slashActions = useRef<SlashActions>({ image: () => {}, draw: () => {}, file: () => {}, ink: () => {} });
  slashActions.current = {
    image: () => fileInput.current?.click(),
    draw: () => setDraw({ scene: null, pos: null }),
    file: () => pickFilesRef.current(),
    ink: () => setInking(true),
  };

  // ---------- ink (drawing on the note) ----------
  const [parsed] = useState(() => splitInk(stripMeta(initial)));
  const [strokes, setStrokes] = useState<Stroke[]>(parsed.strokes);
  const strokesRef = useRef(strokes);
  strokesRef.current = strokes;
  const [inkUndo, setInkUndo] = useState<Stroke[][]>([]);
  const [inking, setInking] = useState(false);
  const [tool, setTool] = useState<Tool>("pen");
  const [penColor, setPenColor] = useState(PEN_COLORS[0]);
  const [hlColor, setHlColor] = useState(HL_COLORS[0]);
  const [inkWidth, setInkWidth] = useState(4);
  const changeInk = (next: Stroke[]) => {
    setInkUndo((u) => [...u.slice(-49), strokesRef.current]);
    strokesRef.current = next;
    setStrokes(next);
    markDirty();
  };
  const undoInk = () =>
    setInkUndo((u) => {
      if (!u.length) return u;
      const prev = u[u.length - 1];
      strokesRef.current = prev;
      setStrokes(prev);
      markDirty();
      return u.slice(0, -1);
    });
  const [slash] = useState(() => createSlashCommand(() => slashActions.current));

  const editor = useEditor({
    shouldRerenderOnTransaction: true,
    extensions: [
      StarterKit.configure({ link: { openOnClick: false, autolink: true } }),
      TextStyleKit,
      Highlight.configure({ multicolor: true }),
      TextAlign.configure({ types: ["heading", "paragraph"] }),
      TaskList,
      TaskItem.configure({ nested: true }),
      TableKit.configure({ table: { resizable: true } }),
      Details.configure({ persist: true }),
      DetailsSummary,
      DetailsContent,
      DrawingImage.configure({ allowBase64: true }),
      FileAttachment,
      InkAnchors,
      Placeholder.configure({
        includeChildren: true,
        placeholder: ({ node }) =>
          node.type.name === "heading"
            ? "Heading"
            : node.type.name === "detailsSummary"
              ? "Section title"
              : "Type '/' for commands, or just start writing…",
      }),
      CharacterCount,
      slash,
    ],
    content: parsed.html,
    autofocus: "end",
    editorProps: {
      handleDoubleClickOn: (_view, pos, node) => {
        if (node.type.name === "image" && node.attrs.drawing) {
          setDraw({ scene: node.attrs.drawing, pos });
          return true;
        }
        return false;
      },
      handleClick: (_view, _pos, event) => {
        const file = (event.target as HTMLElement).closest<HTMLElement>("[data-file]");
        if (file) {
          const path = file.getAttribute("data-file") ?? "";
          const go = event.ctrlKey || event.metaKey ? api.revealItem(path) : api.openItem(path);
          go.catch((err) => setAttachMsg({ text: `Can't open ${file.getAttribute("data-name")}: ${errText(err)}`, error: true }));
          return true;
        }
        const a = (event.target as HTMLElement).closest("a");
        if (a && (event.ctrlKey || event.metaKey)) {
          api.openUrl(a.getAttribute("href") ?? "").catch(() => {});
          return true;
        }
        return false;
      },
    },
    onUpdate: () => markDirtyRef.current(),
  });

  function markDirty() {
    dirty.current = true;
    setStatus("dirty");
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => saveRef.current(), 700);
  }
  const markDirtyRef = useRef(markDirty);
  markDirtyRef.current = markDirty;

  const save = async () => {
    window.clearTimeout(timer.current);
    if (!dirty.current || !editor) return;
    dirty.current = false;
    setStatus("saving");
    try {
      await api.writeText(path, META + editor.getHTML() + inkComment(strokesRef.current));
      setStatus("saved");
      onSavedRef.current();
    } catch {
      dirty.current = true;
      setStatus("error");
    }
  };
  const saveRef = useRef(save);
  saveRef.current = save;

  /** Copies files into the vault, then puts them at the cursor as file cards. */
  const attach = async (count: number, copy: () => Promise<Attachment[]>) => {
    if (!editor || !count) return;
    setAttachMsg({ text: `Adding ${count} file${count === 1 ? "" : "s"}…` });
    try {
      const files = await copy();
      editor.chain().focus().insertContent(attachmentNodes(files)).run();
      setAttachMsg(null);
    } catch (err) {
      setAttachMsg({ text: errText(err), error: true });
    }
  };
  const attachRef = useRef(attach);
  attachRef.current = attach;
  const pickFiles = async () => {
    if (IS_MOBILE) return attachInput.current?.click();
    const picked = await openDialog({ multiple: true, title: "Put files inside this note" });
    const paths = picked === null ? [] : Array.isArray(picked) ? picked : [picked];
    await attach(paths.length, () => api.attachFiles(paths));
  };
  const flash = (text: string) => {
    setAttachMsg({ text });
    window.setTimeout(() => setAttachMsg((m) => (m?.text === text ? null : m)), 3000);
  };
  /** Copies the whole note: text only, or text + formatting + pictures + attached files. */
  const copyNote = async (all: boolean) => {
    if (!editor) return;
    const text = editor.getText({ blockSeparator: "\n\n" }).trim();
    try {
      if (!all) {
        await navigator.clipboard.writeText(text);
        return flash("Text copied");
      }
      const files: string[] = [];
      const images: { name: string; data: string }[] = [];
      editor.state.doc.descendants((node) => {
        if (node.type.name === "fileAttachment" && node.attrs.path) files.push(node.attrs.path);
        if (node.type.name === "image" && String(node.attrs.src).startsWith("data:image/"))
          images.push({ name: String(node.attrs.alt || "Picture").replace(/\.[a-z0-9]{1,5}$/i, ""), data: node.attrs.src });
      });
      const count = await api.copyNote({ text, html: editor.getHTML(), files, images });
      flash(count ? `Copied text + ${count} file${count === 1 ? "" : "s"}. Paste anywhere` : "Copied");
    } catch (err) {
      setAttachMsg({ text: `Copy failed: ${errText(err)}`, error: true });
    }
  };

  const pickFilesRef = useRef(pickFiles);
  pickFilesRef.current = pickFiles;
  useEffect(() => registerDropTarget((paths) => void attachRef.current(paths.length, () => api.attachFiles(paths))), []);
  useEffect(() => {
    const unregister = registerFlush(() => saveRef.current());
    return () => {
      unregister();
      void saveRef.current();
    };
  }, []);

  if (!editor) return null;

  const words = editor.storage.characterCount?.words?.() ?? 0;

  return (
    <div className="rich">
      <Toolbar
        editor={editor}
        onImage={() => fileInput.current?.click()}
        onFile={() => void pickFiles()}
        onCopy={(all) => void copyNote(all)}
        inking={inking}
        onInk={() => setInking(!inking)}
        onDraw={(edit) => {
          if (edit) {
            const pos = editor.state.selection.from;
            setDraw({ scene: editor.getAttributes("image").drawing, pos });
          } else setDraw({ scene: null, pos: null });
        }}
      />
      {inking && (
        <InkBar
          tool={tool}
          setTool={setTool}
          color={tool === "highlighter" ? hlColor : penColor}
          setColor={tool === "highlighter" ? setHlColor : setPenColor}
          width={inkWidth}
          setWidth={setInkWidth}
          canUndo={inkUndo.length > 0}
          onUndo={undoInk}
          onClear={() => strokes.length && window.confirm("Remove all drawing and highlighting from this note?") && changeInk([])}
          onDone={() => setInking(false)}
        />
      )}
      <div
        className="rich-scroll"
        tabIndex={-1}
        onKeyDown={(e) => {
          if (e.key === "s" && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            saveRef.current();
          } else if (inking && e.key.toLowerCase() === "z" && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            undoInk();
          } else if (inking && e.key === "Escape") {
            setInking(false);
          }
        }}
      >
        <div className="rich-content">
          {header}
          <div className="ink-wrap">
            <EditorContent editor={editor} />
            <InkLayer
              editor={editor}
              strokes={strokes}
              onChange={changeInk}
              active={inking}
              tool={tool}
              color={tool === "highlighter" ? hlColor : penColor}
              width={inkWidth}
            />
          </div>
        </div>
      </div>

      <BubbleMenu
        editor={editor}
        className="bubble-menu"
        shouldShow={showBubble}
      >
        <select
          className="tb-select"
          title="Turn into"
          value={
            editor.isActive("heading", { level: 1 })
              ? "h1"
              : editor.isActive("heading", { level: 2 })
                ? "h2"
                : editor.isActive("heading", { level: 3 })
                  ? "h3"
                  : "p"
          }
          onChange={(e) => {
            const v = e.target.value;
            if (v === "p") editor.chain().focus().setParagraph().run();
            else editor.chain().focus().setHeading({ level: Number(v[1]) as 1 | 2 | 3 }).run();
          }}
        >
          <option value="p">Text</option>
          <option value="h1">Title</option>
          <option value="h2">Heading</option>
          <option value="h3">Subheading</option>
        </select>
        <Btn title="Bold" on={editor.isActive("bold")} onClick={() => editor.chain().focus().toggleBold().run()}>
          <b>B</b>
        </Btn>
        <Btn title="Italic" on={editor.isActive("italic")} onClick={() => editor.chain().focus().toggleItalic().run()}>
          <i>I</i>
        </Btn>
        <Btn title="Underline" on={editor.isActive("underline")} onClick={() => editor.chain().focus().toggleUnderline().run()}>
          <u>U</u>
        </Btn>
        <Btn title="Strikethrough" on={editor.isActive("strike")} onClick={() => editor.chain().focus().toggleStrike().run()}>
          <s>S</s>
        </Btn>
        <Btn title="Inline code" on={editor.isActive("code")} onClick={() => editor.chain().focus().toggleCode().run()}>
          <Icon name="code" size={15} />
        </Btn>
        <span className="tb-sep" />
        {HIGHLIGHTS.slice(0, 4).map((col) => (
          <button
            key={col}
            className="swatch mini"
            title="Highlight"
            style={{ background: col }}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => editor.chain().focus().toggleHighlight({ color: col }).run()}
          />
        ))}
        <Swatches
          icon="color"
          title="Text color"
          colors={TEXT_COLORS}
          current={editor.getAttributes("textStyle").color}
          onPick={(col) => editor.chain().focus().setColor(col).run()}
          onClear={() => editor.chain().focus().unsetColor().run()}
        />
        <Btn
          title="Link"
          on={editor.isActive("link")}
          onClick={() => {
            if (editor.isActive("link")) return void editor.chain().focus().unsetLink().run();
            const url = window.prompt("Link URL");
            if (url) editor.chain().focus().setLink({ href: url.includes("://") ? url : `https://${url}` }).run();
          }}
        >
          <Icon name="link" size={15} />
        </Btn>
      </BubbleMenu>
      <div className="editor-status">
        <span>
          {words} words · type / for blocks · select text to format · drop files to attach them
        </span>
        {attachMsg && (
          <span className={`attach-msg ${attachMsg.error ? "error" : ""}`} onClick={() => setAttachMsg(null)}>
            {attachMsg.text}
          </span>
        )}
        <span className={`save-state ${status}`}>
          {status === "saved" ? "Saved" : status === "saving" ? "Saving…" : status === "error" ? "Save failed" : "Editing"}
        </span>
      </div>

      <input
        ref={fileInput}
        type="file"
        accept="image/*"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (!file) return;
          const r = new FileReader();
          r.onload = () => editor.chain().focus().setImage({ src: r.result as string, alt: file.name }).run();
          r.readAsDataURL(file);
        }}
      />

      <input
        ref={attachInput}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = "";
          void attach(files.length, async () => {
            const out: Attachment[] = [];
            for (const f of files) out.push(await attachBlob(f));
            return out;
          });
        }}
      />

      {draw && (
        <Suspense fallback={<div className="overlay">Loading drawing tools…</div>}>
          <DrawModal
            scene={draw.scene}
            onClose={() => setDraw(null)}
            onInsert={({ src, drawing }) => {
              if (draw.pos !== null) {
                const pos = draw.pos;
                editor
                  .chain()
                  .focus()
                  .command(({ tr }) => {
                    const node = tr.doc.nodeAt(pos);
                    if (!node || node.type.name !== "image") return false;
                    tr.setNodeMarkup(pos, undefined, { ...node.attrs, src, drawing });
                    return true;
                  })
                  .run();
              } else {
                editor
                  .chain()
                  .focus()
                  .insertContent([{ type: "image", attrs: { src, alt: "Drawing", drawing } }, { type: "paragraph" }])
                  .run();
              }
            }}
          />
        </Suspense>
      )}
    </div>
  );
}

/** Rich text note stored as an HTML file (Title.note.html). */
export function RichEditor({ path, onSaved, header }: { path: string; onSaved: () => void; header?: ReactNode }) {
  const [html, setHtml] = useState<string | null>(null);
  useEffect(() => {
    setHtml(null);
    api.readText(path).then(setHtml);
  }, [path]);
  if (html === null) return <div className="viewer-loading">Loading…</div>;
  return <EditorInner key={path} path={path} initial={html} onSaved={onSaved} header={header} />;
}
