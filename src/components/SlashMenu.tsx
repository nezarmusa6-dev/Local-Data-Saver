// "/" command menu, Notion-style: type "/" then filter and press Enter to insert a block.
import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import { Extension, type Editor, type Range } from "@tiptap/core";
import { ReactRenderer } from "@tiptap/react";
import Suggestion, { type SuggestionKeyDownProps, type SuggestionProps } from "@tiptap/suggestion";
import { PluginKey } from "@tiptap/pm/state";
import { Icon } from "../icons";

export interface SlashActions {
  image: () => void;
  draw: () => void;
  file: () => void;
  ink: () => void;
}

interface Cmd {
  title: string;
  hint: string;
  icon: string;
  keys: string;
  run: (editor: Editor, range: Range) => void;
}

const commands = (actions: () => SlashActions): Cmd[] => [
  { title: "Text", hint: "Plain paragraph", icon: "note", keys: "paragraph normal", run: (e, r) => e.chain().focus().deleteRange(r).setParagraph().run() },
  { title: "Title", hint: "Big section title", icon: "h1", keys: "h1 heading1 big", run: (e, r) => e.chain().focus().deleteRange(r).setHeading({ level: 1 }).run() },
  { title: "Heading", hint: "Medium heading", icon: "h2", keys: "h2 heading2", run: (e, r) => e.chain().focus().deleteRange(r).setHeading({ level: 2 }).run() },
  { title: "Subheading", hint: "Small heading", icon: "h3", keys: "h3 heading3", run: (e, r) => e.chain().focus().deleteRange(r).setHeading({ level: 3 }).run() },
  { title: "Bullet list", hint: "Simple list", icon: "ul", keys: "unordered points", run: (e, r) => e.chain().focus().deleteRange(r).toggleBulletList().run() },
  { title: "Numbered list", hint: "1, 2, 3…", icon: "ol", keys: "ordered numbers", run: (e, r) => e.chain().focus().deleteRange(r).toggleOrderedList().run() },
  { title: "To-do list", hint: "Checkboxes", icon: "check", keys: "todo task checklist checkbox", run: (e, r) => e.chain().focus().deleteRange(r).toggleTaskList().run() },
  { title: "Toggle section", hint: "Collapsible block", icon: "section", keys: "details collapse fold accordion", run: (e, r) => e.chain().focus().deleteRange(r).setDetails().run() },
  { title: "Quote", hint: "Quoted text", icon: "quote", keys: "blockquote citation", run: (e, r) => e.chain().focus().deleteRange(r).toggleBlockquote().run() },
  { title: "Code", hint: "Code block", icon: "code", keys: "pre snippet", run: (e, r) => e.chain().focus().deleteRange(r).toggleCodeBlock().run() },
  { title: "Divider", hint: "Separate sections", icon: "hr", keys: "line separator hr rule", run: (e, r) => e.chain().focus().deleteRange(r).setHorizontalRule().run() },
  { title: "Table", hint: "3 × 3 grid", icon: "table", keys: "grid rows columns", run: (e, r) => e.chain().focus().deleteRange(r).insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run() },
  { title: "Picture", hint: "Insert an image", icon: "image", keys: "image photo picture", run: (e, r) => { e.chain().focus().deleteRange(r).run(); actions().image(); } },
  { title: "File", hint: "Put a file inside the note", icon: "paperclip", keys: "file attach attachment upload document pdf", run: (e, r) => { e.chain().focus().deleteRange(r).run(); actions().file(); } },
  { title: "Draw on note", hint: "Pen & highlighter over your text", icon: "pen", keys: "draw ink pen highlighter marker annotate", run: (e, r) => { e.chain().focus().deleteRange(r).run(); actions().ink(); } },
  { title: "Sketch", hint: "A drawing as a picture", icon: "board", keys: "sketch drawing picture canvas", run: (e, r) => { e.chain().focus().deleteRange(r).run(); actions().draw(); } },
];

interface MenuRef {
  onKeyDown: (p: SuggestionKeyDownProps) => boolean;
}

const MenuList = forwardRef<MenuRef, SuggestionProps<Cmd>>(function MenuList(props, ref) {
  const [index, setIndex] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => setIndex(0), [props.items]);
  useEffect(() => {
    listRef.current?.querySelector(".slash-item.on")?.scrollIntoView({ block: "nearest" });
  }, [index]);

  const pick = (i: number) => {
    const item = props.items[i];
    if (item) props.command(item);
  };

  useImperativeHandle(ref, () => ({
    onKeyDown: ({ event }) => {
      if (!props.items.length) return false;
      if (event.key === "ArrowDown") {
        setIndex((i) => (i + 1) % props.items.length);
        return true;
      }
      if (event.key === "ArrowUp") {
        setIndex((i) => (i + props.items.length - 1) % props.items.length);
        return true;
      }
      if (event.key === "Enter" || event.key === "Tab") {
        pick(index);
        return true;
      }
      return false;
    },
  }));

  const rect = props.clientRect?.();
  if (!rect) return null;
  const below = rect.bottom + 330 < window.innerHeight;
  const style = {
    left: Math.min(rect.left, window.innerWidth - 290),
    top: below ? rect.bottom + 6 : undefined,
    bottom: below ? undefined : window.innerHeight - rect.top + 6,
  };

  return (
    <div className="slash-menu" style={style} ref={listRef} onMouseDown={(e) => e.preventDefault()}>
      {props.items.length === 0 ? (
        <div className="slash-empty">No matching blocks</div>
      ) : (
        <>
          <div className="slash-head">Blocks</div>
          {props.items.map((c, i) => (
            <button
              key={c.title}
              className={`slash-item ${i === index ? "on" : ""}`}
              onMouseEnter={() => setIndex(i)}
              onClick={() => pick(i)}
            >
              <span className="slash-icon">
                {c.icon.startsWith("h") && c.icon.length === 2 ? <b>{c.icon.toUpperCase()}</b> : <Icon name={c.icon} size={17} />}
              </span>
              <span className="slash-text">
                <strong>{c.title}</strong>
                <span>{c.hint}</span>
              </span>
            </button>
          ))}
        </>
      )}
    </div>
  );
});

export function createSlashCommand(actions: () => SlashActions) {
  const all = commands(actions);
  return Extension.create({
    name: "slashCommand",
    addProseMirrorPlugins() {
      return [
        Suggestion<Cmd>({
          pluginKey: new PluginKey("slashCommand"),
          editor: this.editor,
          char: "/",
          allow: ({ editor }) => !editor.isActive("codeBlock"),
          items: ({ query }) => {
            const q = query.toLowerCase().trim();
            return all.filter((c) => !q || c.title.toLowerCase().includes(q) || c.keys.includes(q));
          },
          command: ({ editor, range, props }) => props.run(editor, range),
          render: () => {
            let renderer: ReactRenderer<MenuRef, SuggestionProps<Cmd>> | null = null;
            return {
              onStart: (props) => {
                renderer = new ReactRenderer(MenuList, { props, editor: props.editor });
                document.body.appendChild(renderer.element);
              },
              onUpdate: (props) => renderer?.updateProps(props),
              onKeyDown: (props) => {
                if (props.event.key === "Escape") {
                  renderer?.destroy();
                  renderer?.element.remove();
                  renderer = null;
                  return true;
                }
                return renderer?.ref?.onKeyDown(props) ?? false;
              },
              onExit: () => {
                renderer?.destroy();
                renderer?.element.remove();
                renderer = null;
              },
            };
          },
        }),
      ];
    },
  });
}
