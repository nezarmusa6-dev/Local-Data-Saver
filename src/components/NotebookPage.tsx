// Notebook: a book of pages you open two at a time and turn like paper. Draw and write on every
// page; titles you place go into the Index (the first page) and take you straight to their page.
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { api, errText, flushAll, formatDate, importBlob, parentOf, registerFlush, type FolderNode, type Item } from "../api";
import { IS_MOBILE } from "../platform";
import { Icon } from "../icons";
import { HL_COLORS, linePath, penPath } from "./Ink";
import { PAPERS, paperOf, paperStyle, type Paper } from "../paper";

/** Older versions kept notebooks in the hidden .vault folder; they are moved into real folders (see migrateOldNotebooks). */
const LIST_FILE = ".vault/notebooks.json";
const bookFile = (id: string) => `.vault/notebook-${id}.json`;
/** Where moved notebooks from older versions go. */
const MIGRATED_FOLDER = "Notebooks";

/** Page size in page units (pages are scaled to fit the window). */
export const PW = 560;
export const PH = 780;
/** Where the first line sits on lined paper (room for a heading). */
export const LINES_TOP = 76;

type Pt = [number, number, number];
export type MarkKind = "pen" | "highlighter" | "line" | "arrow" | "rect" | "ellipse";
export interface Mark {
  id: string;
  t: MarkKind;
  /** Colour; "auto" = dark on light paper, light on dark paper. */
  c: string;
  w: number;
  p: Pt[];
}
export interface TextBox {
  id: string;
  x: number;
  y: number;
  w: number;
  text: string;
  size: number;
  c: string;
  /** 0 = plain text, 1 = main title, 2 = sub-title. Titles are listed in the Index. */
  level: 0 | 1 | 2;
  /** "hand" = the whiteboard's hand-written font; missing / "sans" = plain (older notebooks). */
  font?: TextFont;
}
export type TextFont = "hand" | "sans";
/** CSS font stacks; the PDF export draws with the same ones. */
export const HAND_FONT = `"VaultHand", "Segoe Print", "Comic Sans MS", cursive`;
export const SANS_FONT = `"Segoe UI Variable", "Segoe UI", system-ui, sans-serif`;
export const fontOf = (t: Pick<TextBox, "font">) => (t.font === "hand" ? HAND_FONT : SANS_FONT);
/** The hand font has no bold, so titles in it stay regular (size sets them apart). */
export const weightOf = (t: Pick<TextBox, "font" | "level">) => (t.level && t.font !== "hand" ? 700 : 400);
export interface NbPage {
  id: string;
  paper: string;
  marks: Mark[];
  texts: TextBox[];
}
export interface Book {
  id: string;
  name: string;
  cover: string;
  indexPaper: string;
  pages: NbPage[];
  created: number;
  modified: number;
}

type Tool = "hand" | "pen" | "highlighter" | "eraser" | "line" | "arrow" | "rect" | "ellipse" | "text" | "title" | "subtitle";
const TEXT_TOOLS: Tool[] = ["text", "title", "subtitle"];
const DRAW_TOOLS: Tool[] = ["pen", "highlighter", "line", "arrow", "rect", "ellipse"];

const COVERS = ["#5b6ae0", "#c8483f", "#2f9e6e", "#d99a2b", "#8e5bd6", "#2b8cc4", "#3a3f4b", "#b5487e"];
const COLORS = ["auto", "#1f2328", "#ffffff", "#e03131", "#f08c00", "#f2c94c", "#2f9e44", "#1c7ed6", "#5aa9ff", "#7048e8", "#e64980", "#8a5a3c"];
const WIDTHS = [2, 4, 7, 12];
const SIZES = [14, 18, 24, 32, 44];
const LEVEL_SIZE = { 1: 32, 2: 23 } as const;
const ZOOM_MIN = 0.5;
const ZOOM_MAX = 4;

const newId = () => Math.random().toString(36).slice(2, 10);
export const blankPage = (paper: string): NbPage => ({ id: newId(), paper, marks: [], texts: [] });
export const inkFor = (c: string, paper: Paper) => (c === "auto" || !c ? (paper.dark ? "#eef0f4" : "#1f2328") : c);

/** Titles in page order (top to bottom on each page): what the Index shows. */
export function indexEntries(book: Pick<Book, "pages">) {
  const out: { page: number; id: string; text: string; level: 1 | 2; font: TextFont }[] = [];
  book.pages.forEach((pg, i) => {
    pg.texts
      .filter((t) => t.level && t.text.trim())
      .sort((a, b) => a.y - b.y || a.x - b.x)
      .forEach((t) => out.push({ page: i + 1, id: t.id, text: t.text.trim().split("\n")[0], level: t.level as 1 | 2, font: t.font ?? "sans" }));
  });
  return out;
}

function normalizeBook(raw: any): Book {
  const id: string = typeof raw?.id === "string" ? raw.id : newId();
  const pages: NbPage[] = Array.isArray(raw?.pages)
    ? raw.pages.map((p: any) => ({ id: p.id ?? newId(), paper: p.paper ?? "ruled", marks: p.marks ?? [], texts: p.texts ?? [] }))
    : [];
  return {
    id,
    name: raw?.name ?? "Notebook",
    cover: raw?.cover ?? COVERS[0],
    indexPaper: raw?.indexPaper ?? "ruled",
    pages: pages.length ? pages : [blankPage("ruled")],
    created: raw?.created ?? Date.now(),
    modified: raw?.modified ?? Date.now(),
  };
}

// ---------- geometry ----------

function segDist(x: number, y: number, a: Pt, b: Pt) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len = dx * dx + dy * dy;
  const t = len ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / len)) : 0;
  return Math.hypot(x - (a[0] + t * dx), y - (a[1] + t * dy));
}
function outline(m: Mark): Pt[] {
  if (m.t === "pen" || m.t === "highlighter" || m.t === "line" || m.t === "arrow") return m.p;
  const [a, b] = m.p;
  if (m.t === "rect") return [a, [b[0], a[1], 0], b, [a[0], b[1], 0], a];
  const cx = (a[0] + b[0]) / 2;
  const cy = (a[1] + b[1]) / 2;
  const rx = Math.abs(b[0] - a[0]) / 2;
  const ry = Math.abs(b[1] - a[1]) / 2;
  return Array.from({ length: 41 }, (_, i): Pt => [cx + rx * Math.cos((i / 40) * Math.PI * 2), cy + ry * Math.sin((i / 40) * Math.PI * 2), 0]);
}
export function hitMark(m: Mark, x: number, y: number, r: number): boolean {
  const pts = outline(m);
  const rr = r + (m.t === "highlighter" ? m.w / 2 : m.w);
  if (pts.length === 1) return Math.hypot(pts[0][0] - x, pts[0][1] - y) < rr;
  for (let i = 1; i < pts.length; i++) if (segDist(x, y, pts[i - 1], pts[i]) < rr) return true;
  return false;
}

function MarkView({ m, paper }: { m: Mark; paper: Paper }) {
  const c = inkFor(m.c, paper);
  switch (m.t) {
    case "pen":
      return <path d={penPath(m.p, m.w)} fill={c} />;
    case "highlighter":
      return <path d={linePath(m.p)} stroke={c} strokeWidth={m.w} strokeOpacity={0.4} fill="none" strokeLinecap="round" strokeLinejoin="round" />;
    case "line":
    case "arrow": {
      const [a, b] = m.p;
      const ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
      const h = 10 + m.w * 2.2;
      const head =
        m.t === "arrow"
          ? `M${b[0] - h * Math.cos(ang - 0.45)} ${b[1] - h * Math.sin(ang - 0.45)} L${b[0]} ${b[1]} L${b[0] - h * Math.cos(ang + 0.45)} ${b[1] - h * Math.sin(ang + 0.45)}`
          : "";
      return <path d={`M${a[0]} ${a[1]} L${b[0]} ${b[1]} ${head}`} stroke={c} strokeWidth={m.w} fill="none" strokeLinecap="round" strokeLinejoin="round" />;
    }
    case "rect": {
      const [a, b] = m.p;
      return <rect x={Math.min(a[0], b[0])} y={Math.min(a[1], b[1])} width={Math.abs(b[0] - a[0])} height={Math.abs(b[1] - a[1])} rx={3} stroke={c} strokeWidth={m.w} fill="none" />;
    }
    case "ellipse": {
      const [a, b] = m.p;
      return <ellipse cx={(a[0] + b[0]) / 2} cy={(a[1] + b[1]) / 2} rx={Math.abs(b[0] - a[0]) / 2} ry={Math.abs(b[1] - a[1]) / 2} stroke={c} strokeWidth={m.w} fill="none" />;
    }
  }
}

// ---------- one page ----------

interface Live {
  tool: Tool;
  color: string;
  width: number;
  textSize: number;
  font: TextFont;
  editing: string | null;
  setEditing: (id: string | null) => void;
  /** Change this page; `key` merges a run of small edits (typing, dragging) into one undo step. */
  change: (fn: (p: NbPage) => NbPage, key?: string) => void;
  onFocusPage: () => void;
  /** Start turning the page by dragging (hand tool). */
  onSwipe: (e: React.PointerEvent) => void;
  flash: string | null;
}

const PageView = memo(function PageView({ page, num, side, live, focused }: { page: NbPage; num: number; side: string; live?: Live; focused?: boolean }) {
  const paper = paperOf(page.paper);
  const ref = useRef<HTMLDivElement>(null);
  const [draft, setDraft] = useState<Mark | null>(null);
  const erasing = useRef(false);
  const pageRef = useRef(page);
  pageRef.current = page;

  const toPt = (e: { clientX: number; clientY: number; pointerType?: string; pressure?: number }): Pt => {
    const r = ref.current!.getBoundingClientRect();
    const pr = e.pointerType === "pen" ? e.pressure || 0.5 : 0.5;
    return [Math.round(((e.clientX - r.left) * PW * 10) / r.width) / 10, Math.round(((e.clientY - r.top) * PH * 10) / r.height) / 10, pr];
  };

  const eraseAt = (x: number, y: number) => {
    const keep = pageRef.current.marks.filter((m) => !hitMark(m, x, y, 8));
    if (keep.length !== pageRef.current.marks.length) live!.change((p) => ({ ...p, marks: p.marks.filter((m) => keep.includes(m)) }), "erase");
  };

  const onDown = (e: React.PointerEvent) => {
    if (!live || e.button > 0) return;
    live.onFocusPage();
    if ((e.target as Element).closest(".nb-text, .nb-text-tools")) return;
    const { tool } = live;
    if (tool === "hand") return live.onSwipe(e);
    e.preventDefault();
    if (live.editing) live.setEditing(null);
    const pt = toPt(e);
    if (TEXT_TOOLS.includes(tool)) {
      const level = tool === "title" ? 1 : tool === "subtitle" ? 2 : 0;
      const size = level ? LEVEL_SIZE[level] : live.textSize;
      const x = Math.min(pt[0], PW - 120);
      const box: TextBox = { id: newId(), x, y: Math.max(4, pt[1] - size * 0.75), w: Math.max(120, PW - x - 36), text: "", size, c: live.color, level, font: live.font };
      live.change((p) => ({ ...p, texts: [...p.texts, box] }));
      // After this click finishes, so the new box keeps the focus.
      window.setTimeout(() => live.setEditing(box.id), 0);
      return;
    }
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    if (tool === "eraser") {
      erasing.current = true;
      return eraseAt(pt[0], pt[1]);
    }
    const t = tool as MarkKind;
    const w = t === "highlighter" ? live.width * 4 + 6 : live.width;
    const c = t === "highlighter" ? (HL_COLORS.includes(live.color) ? live.color : HL_COLORS[0]) : live.color;
    setDraft({ id: newId(), t, c, w, p: t === "pen" || t === "highlighter" ? [pt] : [pt, pt] });
  };

  const onMove = (e: React.PointerEvent) => {
    if (!live || !(e.buttons & 1)) return;
    const events = (e.nativeEvent as PointerEvent).getCoalescedEvents?.() ?? [e.nativeEvent];
    if (erasing.current) {
      for (const ev of events) {
        const [x, y] = toPt(ev);
        eraseAt(x, y);
      }
      return;
    }
    if (!draft) return;
    if (draft.t === "pen" || draft.t === "highlighter") {
      const pts = events.map((ev) => toPt(ev));
      setDraft((d) => (d ? { ...d, p: [...d.p, ...pts] } : d));
    } else {
      let b = toPt(e);
      // Shift: straight lines snap to 45°, boxes and circles stay square.
      if (e.shiftKey) {
        const a = draft.p[0];
        const dx = b[0] - a[0];
        const dy = b[1] - a[1];
        if (draft.t === "line" || draft.t === "arrow") {
          const ang = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
          const len = Math.hypot(dx, dy);
          b = [a[0] + len * Math.cos(ang), a[1] + len * Math.sin(ang), 0.5];
        } else {
          const s = Math.max(Math.abs(dx), Math.abs(dy));
          b = [a[0] + Math.sign(dx || 1) * s, a[1] + Math.sign(dy || 1) * s, 0.5];
        }
      }
      setDraft((d) => (d ? { ...d, p: [d.p[0], b] } : d));
    }
  };

  const onUp = () => {
    erasing.current = false;
    if (!draft || !live) return;
    const m = draft;
    setDraft(null);
    if (m.p.length < 2) m.p.push([m.p[0][0] + 0.5, m.p[0][1] + 0.5, m.p[0][2]]);
    const [a, b] = [m.p[0], m.p[m.p.length - 1]];
    if (m.t !== "pen" && m.t !== "highlighter" && Math.hypot(b[0] - a[0], b[1] - a[1]) < 3) return;
    live.change((p) => ({ ...p, marks: [...p.marks, m] }));
  };

  const textColor = (t: TextBox) => inkFor(t.c, paper);

  return (
    <div
      ref={ref}
      className={`nb-page ${side} ${paper.dark ? "dark" : ""} ${live ? `live tool-${live.tool}` : ""} ${focused ? "focused" : ""}`}
      style={paperStyle(paper, 1, [0, 0], { top: LINES_TOP, margin: true })}
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={onUp}
    >
      <svg className="nb-ink" viewBox={`0 0 ${PW} ${PH}`} width={PW} height={PH}>
        {page.marks.map((m) => (
          <MarkView key={m.id} m={m} paper={paper} />
        ))}
        {draft && <MarkView m={draft} paper={paper} />}
      </svg>
      {page.texts.map((t) => (
        <TextBoxView key={t.id} box={t} color={textColor(t)} live={live} flash={live?.flash === t.id} />
      ))}
      <span className="nb-num">{num}</span>
    </div>
  );
});

function TextBoxView({ box, color, live, flash }: { box: TextBox; color: string; live?: Live; flash: boolean }) {
  const editing = live?.editing === box.id;
  const taRef = useRef<HTMLTextAreaElement>(null);

  useLayoutEffect(() => {
    const ta = taRef.current;
    if (!ta) return;
    ta.style.height = "0px";
    ta.style.height = ta.scrollHeight + "px";
  });
  useEffect(() => {
    if (editing) {
      const ta = taRef.current;
      ta?.focus();
      ta?.setSelectionRange(ta.value.length, ta.value.length);
    }
  }, [editing]);

  const patch = (p: Partial<TextBox>, key: string) => live?.change((pg) => ({ ...pg, texts: pg.texts.map((t) => (t.id === box.id ? { ...t, ...p } : t)) }), key);
  const remove = () => live?.change((pg) => ({ ...pg, texts: pg.texts.filter((t) => t.id !== box.id) }));

  /** Drag to move (or, with the handle, to resize); a click without moving starts editing. */
  const startDrag = (e: React.PointerEvent, mode: "move" | "resize") => {
    if (!live || e.button > 0 || editing) return;
    e.stopPropagation();
    e.preventDefault();
    live.onFocusPage();
    const page = (e.currentTarget as HTMLElement).closest(".nb-page") as HTMLElement;
    const k = PW / page.getBoundingClientRect().width;
    const sx = e.clientX;
    const sy = e.clientY;
    let moved = false;
    const move = (ev: PointerEvent) => {
      const dx = (ev.clientX - sx) * k;
      const dy = (ev.clientY - sy) * k;
      if (!moved && Math.hypot(dx, dy) < 4) return;
      moved = true;
      if (mode === "move") patch({ x: Math.round(Math.max(0, Math.min(PW - 40, box.x + dx))), y: Math.round(Math.max(0, Math.min(PH - 20, box.y + dy))) }, "move:" + box.id);
      else patch({ w: Math.round(Math.max(60, Math.min(PW - box.x, box.w + dx))) }, "size:" + box.id);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      if (!moved && mode === "move") live.setEditing(box.id);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  const style: React.CSSProperties = { left: box.x, top: box.y, width: box.w, fontSize: box.size, color, fontFamily: fontOf(box), fontWeight: weightOf(box) };
  const cls = `nb-text level-${box.level} font-${box.font ?? "sans"} ${editing ? "editing" : ""} ${flash ? "flash" : ""}`;
  if (editing && live) {
    return (
      <div className={cls} style={style}>
        <textarea
          ref={taRef}
          value={box.text}
          spellCheck
          placeholder={box.level === 1 ? "Title" : box.level === 2 ? "Sub-title" : "Write…"}
          onChange={(e) => patch({ text: e.target.value }, "text:" + box.id)}
          onKeyDown={(e) => {
            if (e.key === "Escape") (e.target as HTMLTextAreaElement).blur();
            e.stopPropagation();
          }}
          onBlur={() => {
            if (!box.text.trim()) remove();
            if (live.editing === box.id) live.setEditing(null);
          }}
        />
      </div>
    );
  }
  return (
    <div className={cls} style={style} onPointerDown={(e) => startDrag(e, "move")}>
      {box.level > 0 && <span className="nb-text-mark" title="Listed in the Index" />}
      <div className="nb-text-body">{box.text}</div>
      {live && (
        <span className="nb-text-tools">
          <button onPointerDown={(e) => e.stopPropagation()} onClick={remove} title="Delete text">
            <Icon name="close" size={11} />
          </button>
          <span className="nb-text-resize" onPointerDown={(e) => startDrag(e, "resize")} title="Drag to change the width" />
        </span>
      )}
    </div>
  );
}

// ---------- the index page ----------

const IndexPage = memo(function IndexPage({
  book,
  side,
  live,
  onJump,
  onRename,
  onUnlist,
  focused,
  onFocusPage,
}: {
  book: Book;
  side: string;
  live: boolean;
  onJump?: (page: number, id: string) => void;
  onRename?: (id: string, text: string) => void;
  onUnlist?: (id: string) => void;
  focused?: boolean;
  onFocusPage?: () => void;
}) {
  const paper = paperOf(book.indexPaper);
  const entries = useMemo(() => indexEntries(book), [book]);
  const [renaming, setRenaming] = useState<{ id: string; value: string } | null>(null);
  // Main titles are numbered like chapters; sub-titles hang under them.
  let chapter = 0;
  return (
    <div
      className={`nb-page nb-index ${side} ${paper.dark ? "dark" : ""} ${focused ? "focused" : ""}`}
      style={{ ...paperStyle(paper, 1, [0, 0], { top: LINES_TOP, margin: true }), color: inkFor("auto", paper), "--cover": book.cover } as React.CSSProperties}
      onPointerDown={() => onFocusPage?.()}
    >
      <span className="nb-index-ribbon" />
      <h2 className="nb-index-head">Index</h2>
      <svg className="nb-index-swash" viewBox="0 0 120 12" preserveAspectRatio="none" aria-hidden="true">
        <path d="M2 8 C 30 2, 60 11, 118 4" />
      </svg>
      <div className="nb-index-book">
        <span className="nb-index-book-name">{book.name}</span>
        <span className="nb-index-stats">
          {book.pages.length} page{book.pages.length === 1 ? "" : "s"}
          {entries.length > 0 && ` · ${entries.length} heading${entries.length === 1 ? "" : "s"}`}
        </span>
      </div>
      {entries.length === 0 ? (
        <div className="nb-index-empty">
          <div className="nb-index-empty-row">
            <span className="nb-index-num">1</span>
            <span>
              Pick <b>Title</b> in the toolbar and click on a page
            </span>
          </div>
          <div className="nb-index-empty-row sub">
            <span className="nb-index-bullet" />
            <span>
              <b>Sub-title</b> adds a line under it
            </span>
          </div>
          <div className="nb-index-empty-row hint">Every heading shows up here. Click one to open its page.</div>
        </div>
      ) : (
        <ol className="nb-index-list">
          {entries.map((en) => (
            <li key={en.id} className={`level-${en.level} font-${en.font}`}>
              {en.level === 1 ? <span className="nb-index-num">{++chapter}</span> : <span className="nb-index-bullet" />}
              {renaming?.id === en.id ? (
                <input
                  autoFocus
                  value={renaming.value}
                  onChange={(e) => setRenaming({ id: en.id, value: e.target.value })}
                  onKeyDown={(e) => {
                    e.stopPropagation();
                    if (e.key === "Enter") (e.target as HTMLInputElement).blur();
                    if (e.key === "Escape") setRenaming(null);
                  }}
                  onBlur={() => {
                    if (renaming.value.trim()) onRename?.(en.id, renaming.value.trim());
                    setRenaming(null);
                  }}
                />
              ) : (
                <button className="nb-index-entry" disabled={!live} onClick={() => onJump?.(en.page, en.id)} title={`Go to page ${en.page}`}>
                  <span className="nb-index-text" style={{ fontFamily: fontOf(en) }}>
                    {en.text}
                  </span>
                  <span className="nb-index-dots" />
                  <span className="nb-index-page">{en.page}</span>
                </button>
              )}
              {live && !renaming && (
                <span className="nb-index-actions">
                  <button onClick={() => setRenaming({ id: en.id, value: en.text })} title="Rename this heading">
                    <Icon name="edit" size={12} />
                  </button>
                  <button onClick={() => onUnlist?.(en.id)} title="Remove from the Index (keeps the text on its page)">
                    <Icon name="close" size={12} />
                  </button>
                </span>
              )}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
});

// ---------- the open book ----------

type Flip = { from: number; to: number; dir: 1 | -1 };

function BookView({
  book: initial,
  path,
  onBack,
  onGoFolder,
  onRename,
  onSaved,
  notify,
}: {
  book: Book;
  /** The .notebook file in the vault. */
  path: string;
  onBack: () => void;
  onGoFolder: (folder: string) => void;
  /** Renames the file to match a new name. */
  onRename: (title: string) => Promise<void>;
  onSaved: () => void;
  notify: (t: string, e?: boolean) => void;
}) {
  const pathRef = useRef(path);
  pathRef.current = path;
  const [book, setBook] = useState(initial);
  const bookRef = useRef(book);
  bookRef.current = book;
  const [at, setAt] = useState(0);
  const atRef = useRef(at);
  atRef.current = at;
  const [tool, setToolState] = useState<Tool>("pen");
  const [color, setColor] = useState("auto");
  const [width, setWidth] = useState(4);
  const [textSize, setTextSize] = useState(18);
  const [font, setFontState] = useState<TextFont>(() => (localStorage.getItem("nb-font") === "sans" ? "sans" : "hand"));
  const [editing, setEditingState] = useState<string | null>(null);
  const editingRef = useRef(editing);
  const [focusV, setFocusV] = useState(1);
  const [menu, setMenu] = useState<"paper" | "page" | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const [flip, setFlip] = useState<Flip | null>(null);
  const flipRef = useRef<Flip | null>(null);
  flipRef.current = flip;
  const flipEl = useRef<HTMLDivElement>(null);
  const progress = useRef(0);
  const [, forceHist] = useState(0);
  const past = useRef<NbPage[][]>([]);
  const future = useRef<NbPage[][]>([]);
  const lastKey = useRef<string | null>(null);

  // ---- layout: two pages side by side, or one on narrow screens ----
  const stageRef = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ w: 1000, h: 700 });
  useLayoutEffect(() => {
    const el = stageRef.current!;
    const ro = new ResizeObserver(() => setBox({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const perView = box.w < 760 ? 1 : 2;
  const arrowRoom = perView === 2 ? 130 : 24;
  const fit = Math.max(0.2, Math.min((box.w - arrowRoom) / (PW * perView), (box.h - 24) / PH));
  // ---- zoom: 1 = the book fits the window; bigger scrolls ----
  const [zoom, setZoom] = useState(1);
  const scale = fit * zoom;
  const zoomed = zoom > 1.001;
  const scrollRef = useRef<HTMLDivElement>(null);
  const bookEl = useRef<HTMLDivElement>(null);
  /** Where the zoom is centred: a point on the book (as a fraction) that stays under the same spot on screen. */
  const anchor = useRef<{ fx: number; fy: number; px: number; py: number } | null>(null);
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const zoomTo = useCallback((z: number, at?: { x: number; y: number }) => {
    const nz = Math.round(Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, z)) * 100) / 100;
    if (nz === zoomRef.current) return;
    const sc = scrollRef.current;
    const bk = bookEl.current;
    if (sc && bk) {
      const r = bk.getBoundingClientRect();
      const sr = sc.getBoundingClientRect();
      const px = at ? at.x : sr.left + sr.width / 2;
      const py = at ? at.y : sr.top + sr.height / 2;
      anchor.current = { fx: (px - r.left) / r.width, fy: (py - r.top) / r.height, px: px - sr.left, py: py - sr.top };
    }
    setZoom(nz);
  }, []);
  useLayoutEffect(() => {
    const a = anchor.current;
    anchor.current = null;
    const sc = scrollRef.current;
    const bk = bookEl.current;
    if (!a || !sc || !bk) return;
    const r = bk.getBoundingClientRect();
    const sr = sc.getBoundingClientRect();
    sc.scrollLeft += r.left - sr.left + a.fx * r.width - a.px;
    sc.scrollTop += r.top - sr.top + a.fy * r.height - a.py;
  }, [zoom]);
  // Ctrl + wheel (and touchpad pinch, which arrives as Ctrl + wheel) zooms around the pointer.
  useEffect(() => {
    const sc = scrollRef.current;
    if (!sc) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      zoomTo(zoomRef.current * Math.exp(-e.deltaY * 0.0025), { x: e.clientX, y: e.clientY });
    };
    sc.addEventListener("wheel", onWheel, { passive: false });
    return () => sc.removeEventListener("wheel", onWheel);
  }, [zoomTo]);
  /** Hand tool while zoomed in: drag to move around the page. */
  const startPan = (e: React.PointerEvent) => {
    const sc = scrollRef.current;
    if (!sc) return;
    e.preventDefault();
    const sx = e.clientX;
    const sy = e.clientY;
    const l = sc.scrollLeft;
    const t = sc.scrollTop;
    sc.classList.add("panning");
    const move = (ev: PointerEvent) => {
      sc.scrollLeft = l - (ev.clientX - sx);
      sc.scrollTop = t - (ev.clientY - sy);
    };
    const up = () => {
      sc.classList.remove("panning");
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };
  const V = book.pages.length + 1; // the Index is page 0
  const vRef = useRef(V);
  vRef.current = V;
  const startOf = useCallback((v: number) => (perView === 2 ? v - (v % 2) : v), [perView]);
  useEffect(() => setAt((a) => Math.min(startOf(a), startOf(V - 1))), [perView, V, startOf]);

  // ---- saving ----
  const timer = useRef<number | undefined>(undefined);
  const dirty = useRef(false);
  const save = useCallback(async () => {
    window.clearTimeout(timer.current);
    if (!dirty.current) return;
    dirty.current = false;
    const b = bookRef.current;
    try {
      await api.writeText(pathRef.current, JSON.stringify(b));
      onSaved();
    } catch (err) {
      dirty.current = true;
      notify(errText(err), true);
    }
  }, [onSaved, notify]);
  const saveRef = useRef(save);
  saveRef.current = save;
  useEffect(() => {
    const un = registerFlush(() => saveRef.current());
    return () => {
      un();
      void saveRef.current();
    };
  }, []);
  const setBookAndSave = (next: Book) => {
    bookRef.current = next;
    setBook(next);
    dirty.current = true;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => saveRef.current(), 700);
  };

  const commitPages = useCallback((pages: NbPage[], key?: string) => {
    const cur = bookRef.current;
    if (!key || key !== lastKey.current) {
      past.current.push(cur.pages);
      if (past.current.length > 200) past.current.shift();
    }
    lastKey.current = key ?? null;
    future.current = [];
    setBookAndSave({ ...cur, pages, modified: Date.now() });
    forceHist((n) => n + 1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const changePage = useCallback(
    (id: string, fn: (p: NbPage) => NbPage, key?: string) => commitPages(bookRef.current.pages.map((p) => (p.id === id ? fn(p) : p)), key),
    [commitPages],
  );
  /** Switch the text being edited; a box left empty is removed. */
  const setEditing = useCallback(
    (id: string | null) => {
      const prevId = editingRef.current;
      editingRef.current = id;
      setEditingState(id);
      if (!prevId || prevId === id) return;
      const pages = bookRef.current.pages;
      const pg = pages.find((p) => p.texts.some((t) => t.id === prevId && !t.text.trim()));
      if (pg) commitPages(pages.map((p) => (p === pg ? { ...p, texts: p.texts.filter((t) => t.id !== prevId) } : p)), "text:" + prevId);
    },
    [commitPages],
  );
  const undo = () => {
    const prev = past.current.pop();
    if (!prev) return;
    future.current.push(bookRef.current.pages);
    lastKey.current = null;
    setEditing(null);
    setBookAndSave({ ...bookRef.current, pages: prev, modified: Date.now() });
    forceHist((n) => n + 1);
  };
  const redo = () => {
    const next = future.current.pop();
    if (!next) return;
    past.current.push(bookRef.current.pages);
    lastKey.current = null;
    setBookAndSave({ ...bookRef.current, pages: next, modified: Date.now() });
    forceHist((n) => n + 1);
  };

  // ---- turning pages ----
  const applyAngle = useCallback(
    (p: number) => {
      const f = flipRef.current;
      const el = flipEl.current;
      if (!f || !el) return;
      let deg: number;
      if (perView === 2) deg = f.dir === 1 ? -180 * p : 180 * p;
      else deg = f.dir === 1 ? -180 * p : -180 * (1 - p);
      el.style.transform = `rotateY(${deg}deg)`;
      el.style.setProperty("--p", String(p));
    },
    [perView],
  );
  useLayoutEffect(() => applyAngle(progress.current), [flip, applyAngle]);

  const anim = useRef<number | undefined>(undefined);
  const animate = useCallback(
    (target: number, done: () => void) => {
      cancelAnimationFrame(anim.current!);
      const from = progress.current;
      const dur = 140 + 560 * Math.abs(target - from);
      const t0 = performance.now();
      const step = (now: number) => {
        const k = Math.min(1, (now - t0) / dur);
        const e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
        progress.current = from + (target - from) * e;
        applyAngle(progress.current);
        if (k < 1) anim.current = requestAnimationFrame(step);
        else done();
      };
      anim.current = requestAnimationFrame(step);
    },
    [applyAngle],
  );

  const finish = useCallback((f: Flip, completed: boolean) => {
    if (completed) setAt(f.to);
    setFlip(null);
    progress.current = 0;
  }, []);

  const go = useCallback(
    (target: number, flashId?: string) => {
      if (flipRef.current) return;
      const to = startOf(Math.max(0, Math.min(target, vRef.current - 1)));
      const from = atRef.current;
      if (flashId) {
        setFlash(flashId);
        window.setTimeout(() => setFlash(null), 1600);
      }
      if (to === from) return;
      setEditing(null);
      const f: Flip = { from, to, dir: to > from ? 1 : -1 };
      progress.current = 0;
      flipRef.current = f;
      setFlip(f);
      requestAnimationFrame(() => animate(1, () => finish(f, true)));
    },
    [startOf, animate, finish, setEditing],
  );
  const canNext = at + perView < V;
  const next = () => go(at + perView);
  const prev = () => go(at - perView);

  /** Drag a page edge (or, with the hand tool, the page) to turn it; release past a third to finish. */
  const startTurn = (e: React.PointerEvent, fixedDir: 1 | -1 | null) => {
    if (flipRef.current || e.button > 0) return;
    e.preventDefault();
    const sx = e.clientX;
    const travel = PW * perView * scale;
    let f: Flip | null = null;
    const move = (ev: PointerEvent) => {
      const dx = ev.clientX - sx;
      if (!f) {
        if (Math.abs(dx) < 6) return;
        const dir = fixedDir ?? (dx < 0 ? 1 : -1);
        if (Math.sign(dx) === dir) return; // dragging the wrong way
        const to = atRef.current + dir * perView;
        if (to < 0 || to > V - 1) return;
        f = { from: atRef.current, to: startOf(to), dir };
        progress.current = 0;
        flipRef.current = f;
        setEditing(null);
        setFlip(f);
      }
      progress.current = Math.max(0, Math.min(1, (f.dir === 1 ? -dx : dx) / travel));
      applyAngle(progress.current);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      if (!f) {
        // A click on the edge turns the page.
        if (fixedDir === 1 && atRef.current + perView < V) go(atRef.current + perView);
        if (fixedDir === -1 && atRef.current > 0) go(atRef.current - perView);
        return;
      }
      const done = progress.current > 0.3;
      const ff = f;
      animate(done ? 1 : 0, () => finish(ff, done));
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };

  // ---- pages ----
  const addPages = (andGo: boolean) => {
    const pages = bookRef.current.pages;
    const last = pages[pages.length - 1];
    const paper = last?.paper ?? "ruled";
    // Fill the open slot of the last spread, then add a fresh spread.
    const n = perView === 2 ? ((pages.length + 1) % 2 === 1 ? 1 : 2) : 1;
    const fresh = Array.from({ length: n }, () => blankPage(paper));
    commitPages([...pages, ...fresh]);
    if (andGo) window.setTimeout(() => go(pages.length + n), 30);
  };
  const fillSlot = () => {
    const pages = bookRef.current.pages;
    commitPages([...pages, blankPage(pages[pages.length - 1]?.paper ?? "ruled")]);
  };
  const focusPage = focusV >= 1 && focusV < V ? book.pages[focusV - 1] : null;

  const insertAfter = () => {
    const i = focusV; // new page goes after virtual page focusV, i.e. at index focusV
    const pages = [...bookRef.current.pages];
    pages.splice(i, 0, blankPage(focusPage?.paper ?? pages[pages.length - 1]?.paper ?? "ruled"));
    commitPages(pages);
    setMenu(null);
  };
  const deletePage = () => {
    if (!focusPage) return;
    if (book.pages.length <= 1) return notify("A notebook needs at least one page", true);
    const empty = !focusPage.marks.length && !focusPage.texts.length;
    if (!empty && !window.confirm(`Delete page ${focusV}? You can undo this with Ctrl Z.`)) return;
    commitPages(bookRef.current.pages.filter((p) => p.id !== focusPage.id));
    setMenu(null);
  };
  const clearPage = () => {
    if (!focusPage) return;
    changePage(focusPage.id, (p) => ({ ...p, marks: [], texts: [] }));
    setMenu(null);
  };
  const setPaper = (key: string, all: boolean) => {
    if (all) {
      bookRef.current = { ...bookRef.current, indexPaper: key };
      commitPages(bookRef.current.pages.map((p) => ({ ...p, paper: key })));
    } else if (focusV === 0) {
      setBookAndSave({ ...bookRef.current, indexPaper: key, modified: Date.now() });
    } else if (focusPage) {
      changePage(focusPage.id, (p) => ({ ...p, paper: key }));
    }
  };

  // ---- PDF ----
  const [exporting, setExporting] = useState(false);
  const exportPdf = async () => {
    setExporting(true);
    setEditing(null);
    try {
      const { notebookPdf } = await import("../notebookPdf");
      const b = bookRef.current;
      const bytes = await notebookPdf(b);
      const name = (b.name.trim() || "Notebook").replace(/[\\/:*?"<>|]+/g, " ") + ".pdf";
      // Next to the notebook, in the same folder.
      const pdf = await importBlob(parentOf(pathRef.current), new File([bytes as BlobPart], name, { type: "application/pdf" }));
      notify(`Saved "${pdf}" in your vault`);
      if (!IS_MOBILE) api.openItem(pdf).catch(() => {});
    } catch (err) {
      notify(`PDF export failed: ${errText(err)}`, true);
    } finally {
      setExporting(false);
    }
  };

  // ---- the text being edited follows the toolbar ----
  const editingBox = useMemo(() => {
    if (!editing) return null;
    for (const p of book.pages) {
      const t = p.texts.find((x) => x.id === editing);
      if (t) return { page: p, box: t };
    }
    return null;
  }, [editing, book]);
  const patchEditing = (patch: Partial<TextBox>) => {
    if (!editingBox) return;
    changePage(editingBox.page.id, (p) => ({ ...p, texts: p.texts.map((t) => (t.id === editingBox.box.id ? { ...t, ...patch } : t)) }), "style:" + editingBox.box.id);
  };
  const setTool = (t: Tool) => {
    setToolState(t);
    if (editingBox && TEXT_TOOLS.includes(t)) {
      const level = t === "title" ? 1 : t === "subtitle" ? 2 : 0;
      patchEditing({ level, size: level ? LEVEL_SIZE[level] : textSize });
    }
  };
  const pickColor = (c: string) => {
    setColor(c);
    if (editingBox) patchEditing({ c });
  };
  const pickSize = (s: number) => {
    setTextSize(s);
    if (editingBox) patchEditing({ size: s });
  };
  const pickFont = (f: TextFont) => {
    setFontState(f);
    localStorage.setItem("nb-font", f);
    if (editingBox) patchEditing({ font: f });
  };

  // ---- keyboard ----
  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  keys.current = (e: KeyboardEvent) => {
    const tag = (e.target as HTMLElement)?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || (e.target as HTMLElement)?.isContentEditable) return;
    const mod = e.ctrlKey || e.metaKey;
    if (mod && (e.key === "=" || e.key === "+")) {
      e.preventDefault();
      return zoomTo(zoomRef.current * 1.25);
    }
    if (mod && e.key === "-") {
      e.preventDefault();
      return zoomTo(zoomRef.current / 1.25);
    }
    if (mod && e.key === "0") {
      e.preventDefault();
      return zoomTo(1);
    }
    if (mod && e.key.toLowerCase() === "z") {
      e.preventDefault();
      return e.shiftKey ? redo() : undo();
    }
    if (mod && e.key.toLowerCase() === "y") {
      e.preventDefault();
      return redo();
    }
    if (mod || e.altKey) return;
    const k = e.key;
    if (k === "ArrowRight" || k === "PageDown") return next();
    if (k === "ArrowLeft" || k === "PageUp") return prev();
    if (k === "Home") return go(0);
    const map: Record<string, Tool> = { v: "hand", p: "pen", h: "highlighter", e: "eraser", l: "line", a: "arrow", r: "rect", o: "ellipse", t: "text", "1": "title", "2": "subtitle" };
    const t = map[k.toLowerCase()];
    if (t) setTool(t);
  };
  useEffect(() => {
    const h = (e: KeyboardEvent) => keys.current(e);
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, []);

  // ---- rendering ----
  const live = (pg: NbPage, v: number): Live => ({
    tool,
    color,
    width,
    textSize,
    font,
    editing,
    setEditing,
    change: (fn, key) => changePage(pg.id, fn, key),
    onFocusPage: () => setFocusV(v),
    onSwipe: (e) => (zoomed ? startPan(e) : startTurn(e, null)),
    flash,
  });

  const renderSlot = (v: number, side: string, interactive: boolean) => {
    if (v >= V) {
      return (
        <div className={`nb-page nb-blank ${side}`} style={paperStyle(paperOf(book.pages[book.pages.length - 1]?.paper), 1, [0, 0], { top: LINES_TOP, margin: true })}>
          {interactive && (
            <button className="btn nb-blank-add" onClick={fillSlot}>
              <Icon name="plus" size={15} /> New page
            </button>
          )}
        </div>
      );
    }
    if (v === 0)
      return (
        <IndexPage
          key="index"
          book={book}
          side={side}
          live={interactive}
          focused={interactive && focusV === 0}
          onFocusPage={() => setFocusV(0)}
          onJump={(page, id) => go(page, id)}
          onRename={(id, text) => {
            const pg = book.pages.find((p) => p.texts.some((t) => t.id === id));
            if (pg) changePage(pg.id, (p) => ({ ...p, texts: p.texts.map((t) => (t.id === id ? { ...t, text } : t)) }));
          }}
          onUnlist={(id) => {
            const pg = book.pages.find((p) => p.texts.some((t) => t.id === id));
            if (pg) changePage(pg.id, (p) => ({ ...p, texts: p.texts.map((t) => (t.id === id ? { ...t, level: 0 } : t)) }));
          }}
        />
      );
    const pg = book.pages[v - 1];
    return <PageView key={pg.id} page={pg} num={v} side={side} live={interactive ? live(pg, v) : undefined} focused={interactive && focusV === v && perView === 2} />;
  };

  // What lies flat under a page that is turning, and the two faces of that page.
  let under: [number, number | null];
  let front: number | null = null;
  let back: number | null = null;
  if (perView === 2) {
    if (!flip) under = [at, at + 1];
    else if (flip.dir === 1) {
      under = [flip.from, flip.to + 1];
      front = flip.from + 1;
      back = flip.to;
    } else {
      under = [flip.to, flip.from + 1];
      front = flip.from;
      back = flip.to + 1;
    }
  } else {
    if (!flip) under = [at, null];
    else if (flip.dir === 1) {
      under = [flip.to, null];
      front = flip.from;
    } else {
      under = [flip.from, null];
      front = flip.to;
    }
  }

  const sides = perView === 2 ? ["left", "right"] : ["single"];
  const pageLabel =
    perView === 2 ? (at === 0 ? `Index · page 1 of ${V - 1}` : `Pages ${at}${at + 1 < V ? `–${at + 1}` : ""} of ${V - 1}`) : at === 0 ? "Index" : `Page ${at} of ${V - 1}`;
  const showSize = TEXT_TOOLS.includes(tool) || !!editingBox;
  const focusedPaper = focusV === 0 ? book.indexPaper : focusPage?.paper;

  return (
    <div className="nb-open">
      <header className="topbar nb-top">
        <div className="nav-btns">
          <button className="icon-btn" onClick={onBack} title="Back (Alt+←)">
            <Icon name="left" />
          </button>
        </div>
        <button className="nb-folder-link" onClick={() => onGoFolder(parentOf(path))} title="Open the folder this notebook is in">
          <Icon name="folder" size={14} /> {parentOf(path).split("/").pop() || "All folders"}
          <Icon name="chevron" size={12} />
        </button>
        <span className="nb-cover-dot" style={{ background: book.cover }} />
        <input
          className="nb-name"
          value={book.name}
          onChange={(e) => setBookAndSave({ ...bookRef.current, name: e.target.value, modified: Date.now() })}
          onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
          onBlur={() => {
            const name = bookRef.current.name.trim() || "Notebook";
            if (name !== bookRef.current.name) setBookAndSave({ ...bookRef.current, name });
            // The file is named after the notebook.
            onRename(name).catch((err) => notify(errText(err), true));
          }}
          aria-label="Notebook name"
        />
        <span className="nb-pages-label">{pageLabel}</span>
        <div className="nb-top-actions">
          <button className="btn ghost" onClick={() => go(0)} disabled={at === 0} title="Go to the Index (Home)">
            <Icon name="ul" size={15} /> Index
          </button>
          <button className="btn ghost" onClick={exportPdf} disabled={exporting} title="Save the whole notebook as a PDF file in your vault and open it">
            <Icon name="upload" size={15} /> {exporting ? "Exporting…" : "Export PDF"}
          </button>
          <button className="btn" onClick={() => addPages(true)} title="Add new pages at the end">
            <Icon name="plus" size={15} /> Add pages
          </button>
        </div>
      </header>

      <div className="nb-tools" onMouseDown={(e) => e.target instanceof HTMLInputElement || e.preventDefault()}>
        <div className="ink-group">
          {(
            [
              ["hand", "hand", "Hand: move text, drag pages to turn them (V)"],
              ["pen", "pen", "Pen (P)"],
              ["highlighter", "highlight", "Highlighter (H)"],
              ["eraser", "eraser", "Eraser: drag over marks (E)"],
            ] as const
          ).map(([t, icon, title]) => (
            <button key={t} className={tool === t ? "on" : ""} onClick={() => setTool(t)} title={title}>
              <Icon name={icon} size={16} />
            </button>
          ))}
        </div>
        <div className="ink-group">
          {(
            [
              ["line", "line", "Line (L) · Shift for straight angles"],
              ["arrow", "arrowTool", "Arrow (A)"],
              ["rect", "rect", "Rectangle (R) · Shift for a square"],
              ["ellipse", "ellipse", "Circle / ellipse (O)"],
            ] as const
          ).map(([t, icon, title]) => (
            <button key={t} className={tool === t ? "on" : ""} onClick={() => setTool(t)} title={title}>
              <Icon name={icon} size={16} />
            </button>
          ))}
        </div>
        <div className="ink-group">
          <button className={tool === "text" ? "on" : ""} onClick={() => setTool("text")} title="Text: click on a page to write (T)">
            <Icon name="text" size={16} /> Text
          </button>
          <button className={tool === "title" ? "on" : ""} onClick={() => setTool("title")} title="Main title: listed in the Index (1)">
            <Icon name="heading" size={16} /> Title
          </button>
          <button className={tool === "subtitle" ? "on" : ""} onClick={() => setTool("subtitle")} title="Sub-title: listed in the Index under its title (2)">
            <Icon name="subhead" size={16} /> Sub-title
          </button>
        </div>
        {tool !== "eraser" && tool !== "hand" && (
          <div className="ink-group colors">
            {(tool === "highlighter" ? HL_COLORS : COLORS).map((c) => (
              <button
                key={c}
                className={`ink-color ${c === "auto" ? "auto" : ""} ${color === c ? "on" : ""}`}
                style={c === "auto" ? undefined : { background: c }}
                onClick={() => pickColor(c)}
                title={c === "auto" ? "Automatic: black on light paper, white on dark paper" : c}
              />
            ))}
            <label className="ink-color custom" title="Any colour">
              <input type="color" value={color.startsWith("#") ? color : "#1f2328"} onChange={(e) => pickColor(e.target.value)} />
            </label>
          </div>
        )}
        {showSize && (
          <div className="ink-group nb-fonts">
            {(
              [
                ["hand", "Hand-written, like the whiteboard"],
                ["sans", "Plain"],
              ] as const
            ).map(([f, title]) => (
              <button key={f} className={`nb-font ${f} ${(editingBox ? (editingBox.box.font ?? "sans") : font) === f ? "on" : ""}`} onClick={() => pickFont(f)} title={title}>
                Aa
              </button>
            ))}
          </div>
        )}
        {showSize ? (
          <div className="ink-group">
            {SIZES.map((s) => (
              <button key={s} className={`nb-size ${(editingBox ? editingBox.box.size : textSize) === s ? "on" : ""}`} onClick={() => pickSize(s)} title={`${s}px`}>
                <span style={{ fontSize: 9 + SIZES.indexOf(s) * 2.5 }}>A</span>
              </button>
            ))}
          </div>
        ) : (
          DRAW_TOOLS.includes(tool) && (
            <div className="ink-group">
              {WIDTHS.map((w) => (
                <button key={w} className={`ink-width ${width === w ? "on" : ""}`} onClick={() => setWidth(w)} title={["Fine", "Medium", "Thick", "Marker"][WIDTHS.indexOf(w)]}>
                  <span style={{ width: w + 2, height: w + 2 }} />
                </button>
              ))}
            </div>
          )
        )}
        <div className="ink-group nb-zoom">
          <button onClick={() => zoomTo(zoom / 1.25)} disabled={zoom <= ZOOM_MIN} title="Zoom out (Ctrl −)">
            <Icon name="zoomOut" size={16} />
          </button>
          <button className="nb-zoom-pct" onClick={() => zoomTo(1)} title="Fit the page to the window (Ctrl 0)">
            {Math.round(zoom * 100)}%
          </button>
          <button onClick={() => zoomTo(zoom * 1.25)} disabled={zoom >= ZOOM_MAX} title="Zoom in (Ctrl +) · or Ctrl + scroll">
            <Icon name="zoomIn" size={16} />
          </button>
        </div>
        <div className="ink-group">
          <button onClick={undo} disabled={!past.current.length} title="Undo (Ctrl Z)">
            <Icon name="undo" size={16} />
          </button>
          <button onClick={redo} disabled={!future.current.length} title="Redo (Ctrl Y)">
            <Icon name="redo" size={16} />
          </button>
        </div>
        <div className="nb-menus">
          <div className="nb-menu-wrap">
            <button className={`btn ghost ${menu === "paper" ? "on" : ""}`} onClick={() => setMenu(menu === "paper" ? null : "paper")} title="Paper background">
              <Icon name="paper" size={15} /> Paper
            </button>
            {menu === "paper" && (
              <div className="nb-pop nb-paper-pop">
                <div className="nb-pop-title">{focusV === 0 ? "Index page" : focusPage ? `Page ${focusV}` : "Page"} — pick a paper</div>
                <div className="paper-grid">
                  {PAPERS.map((p) => (
                    <button key={p.key} className={`paper-swatch ${focusedPaper === p.key ? "on" : ""}`} onClick={() => setPaper(p.key, false)} title={p.label}>
                      <span style={paperStyle(p, 0.5, [0, 0], { top: 10, margin: true })} />
                      <small>{p.label}</small>
                    </button>
                  ))}
                </div>
                <button className="btn nb-pop-wide" onClick={() => focusedPaper && setPaper(focusedPaper, true)}>
                  Use this paper on every page
                </button>
              </div>
            )}
          </div>
          <div className="nb-menu-wrap">
            <button className={`btn ghost ${menu === "page" ? "on" : ""}`} onClick={() => setMenu(menu === "page" ? null : "page")} title="Page options">
              <Icon name="more" size={15} /> Page
            </button>
            {menu === "page" && (
              <div className="nb-pop nb-page-pop">
                <div className="nb-pop-title">{focusV === 0 ? "Index page" : `Page ${focusV}`}</div>
                <button onClick={insertAfter}>
                  <Icon name="plus" size={14} /> Insert a page after this one
                </button>
                <button onClick={clearPage} disabled={!focusPage}>
                  <Icon name="eraser" size={14} /> Clear this page
                </button>
                <button className="danger-text" onClick={deletePage} disabled={!focusPage}>
                  <Icon name="trash" size={14} /> Delete this page
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      <div className={`nb-stage ${zoomed ? "zoomed" : ""}`} ref={stageRef} onPointerDown={() => menu && setMenu(null)}>
        <button className={`nb-arrow left ${perView === 1 || zoomed ? "floating" : ""}`} onClick={prev} disabled={at === 0 || !!flip} title="Previous page (←)">
          <Icon name="left" size={26} />
        </button>
        <div className={`nb-scroll ${zoomed && tool === "hand" ? "can-pan" : ""}`} ref={scrollRef}>
        <div className="nb-book" ref={bookEl} style={{ width: PW * perView * scale, height: PH * scale }}>
          <div className={`nb-scaler ${perView === 2 ? "two" : "one"}`} style={{ width: PW * perView, height: PH, transform: `scale(${scale})` }}>
            {sides.map((side, i) => {
              const v = under[i];
              return (
                <div key={side} className={`nb-slot ${side}`}>
                  {v !== null && renderSlot(v, side, !flip)}
                </div>
              );
            })}
            {flip && (
              <div ref={flipEl} className={`nb-flipper ${perView === 2 ? (flip.dir === 1 ? "on-right" : "on-left") : "on-single"}`}>
                <div className="nb-face front">
                  {front !== null && renderSlot(front, perView === 2 ? (flip.dir === 1 ? "right" : "left") : "single", false)}
                  <span className="nb-shade" />
                </div>
                {back !== null && (
                  <div className="nb-face back">
                    {renderSlot(back, flip.dir === 1 ? "left" : "right", false)}
                    <span className="nb-shade" />
                  </div>
                )}
              </div>
            )}
            {perView === 2 && <div className="nb-spine" />}
            {!flip && at > 0 && <div className="nb-grab left" onPointerDown={(e) => startTurn(e, -1)} title="Drag or click to turn back" />}
            {!flip && canNext && <div className="nb-grab right" onPointerDown={(e) => startTurn(e, 1)} title="Drag or click to turn the page" />}
          </div>
        </div>
        </div>
        {canNext || flip ? (
          <button className={`nb-arrow right ${perView === 1 || zoomed ? "floating" : ""}`} onClick={next} disabled={!!flip} title="Next page (→)">
            <Icon name="right" size={26} />
          </button>
        ) : (
          <button className={`nb-arrow right add ${perView === 1 || zoomed ? "floating" : ""}`} onClick={() => addPages(true)} title="Add new pages">
            <Icon name="plus" size={24} />
          </button>
        )}
      </div>
    </div>
  );
}

// ---------- notebook files ----------

/** The JSON for a brand-new notebook. */
export function newBookJson(name: string, cover = COVERS[Math.floor(Math.random() * COVERS.length)]): string {
  const book: Book = {
    id: Date.now().toString(36) + newId().slice(0, 4),
    name,
    cover,
    indexPaper: "ruled",
    pages: [blankPage("ruled"), blankPage("ruled"), blankPage("ruled")],
    created: Date.now(),
    modified: Date.now(),
  };
  return JSON.stringify(book);
}

let migrating: Promise<boolean> | null = null;
/**
 * Older versions kept notebooks hidden in .vault. Move each one into a real "Notebooks" folder as a
 * .notebook file, so it lives with everything else. Returns true if anything moved. Runs once.
 */
export function migrateOldNotebooks(): Promise<boolean> {
  migrating ??= (async () => {
    let list: { id: string; name: string }[];
    try {
      const parsed = JSON.parse(await api.readText(LIST_FILE));
      list = Array.isArray(parsed) ? parsed : [];
    } catch {
      return false; // nothing to move
    }
    if (list.length) {
      const top = await api.listFolders();
      const folder = top.some((f) => f.path === MIGRATED_FOLDER) ? MIGRATED_FOLDER : await api.createFolder("", MIGRATED_FOLDER);
      for (const m of list) {
        let content: string;
        try {
          content = await api.readText(bookFile(m.id));
        } catch {
          continue; // its file is already gone
        }
        await api.createNotebook(folder, m.name || "Notebook", content);
        await api.remove(bookFile(m.id)).catch(() => {});
      }
    }
    await api.remove(LIST_FILE).catch(() => {});
    return list.length > 0;
  })().catch(() => {
    migrating = null; // try again next time
    return false;
  });
  return migrating;
}

/** A .notebook file opened as a full page. */
export function NotebookFile({
  item,
  onBack,
  onGoFolder,
  onRename,
  onChanged,
  notify,
}: {
  item: Item;
  onBack: () => void;
  onGoFolder: (folder: string) => void;
  /** Renames the file; resolves to its new path. */
  onRename: (title: string) => Promise<string>;
  onChanged: () => void;
  notify: (t: string, e?: boolean) => void;
}) {
  const [book, setBook] = useState<Book | null>(null);
  const [error, setError] = useState("");
  // After renaming its own file, the open book stays as it is (same pages, same place, same undo).
  const renamedTo = useRef<string | null>(null);
  useEffect(() => {
    if (renamedTo.current === item.path) return;
    renamedTo.current = null;
    let alive = true;
    setBook(null);
    setError("");
    api
      .readText(item.path)
      .then((t) => alive && setBook(normalizeBook(t.trim() ? JSON.parse(t) : { name: item.title })))
      .catch((err) => alive && setError(errText(err)));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item.path]);

  const rename = async (title: string) => {
    if (title === item.title) return;
    await flushAll();
    renamedTo.current = await onRename(title);
  };

  if (error)
    return (
      <div className="empty">
        <Icon name="notebook" size={40} />
        <h3>Couldn't open this notebook</h3>
        <p>{error}</p>
        <button className="btn" onClick={onBack}>
          Back
        </button>
      </div>
    );
  if (!book) return <div className="viewer-loading">Opening notebook…</div>;
  return <BookView key={book.id} book={book} path={item.path} onBack={onBack} onGoFolder={onGoFolder} onRename={rename} onSaved={onChanged} notify={notify} />;
}

// ---------- every notebook in the vault ----------

/** Folder paths, children under their parent, for the "New notebook" picker. */
function flatFolders(nodes: FolderNode[], depth = 0, out: { path: string; name: string; depth: number }[] = []) {
  for (const n of nodes) {
    out.push({ path: n.path, name: n.name, depth });
    flatFolders(n.children, depth + 1, out);
  }
  return out;
}

export function NotebookPage({
  onMenu,
  notify,
  onOpen,
  onGoFolder,
  onItemMenu,
  onChanged,
  folder,
  stamp,
}: {
  /** Changes whenever the vault changed (rename, move, delete…): the list reloads. */
  stamp: number;
  onMenu: () => void;
  notify: (text: string, error?: boolean) => void;
  onOpen: (item: Item) => void;
  onGoFolder: (folder: string) => void;
  /** The app's right-click menu (rename, move, delete…). */
  onItemMenu: (item: Item, x: number, y: number) => void;
  onChanged: () => void;
  /** The folder the user was last in: where new notebooks go by default. */
  folder: string;
}) {
  const [list, setList] = useState<Item[] | null>(null);
  const [creating, setCreating] = useState<{ name: string; folder: string } | null>(null);
  const [folders, setFolders] = useState<{ path: string; name: string; depth: number }[]>([]);

  const load = useCallback(async () => {
    // (App starts this when the vault opens; waiting here makes sure the list includes them.)
    await migrateOldNotebooks();
    try {
      setList(await api.search("type:notebook"));
    } catch (err) {
      notify(errText(err), true);
      setList([]);
    }
  }, [notify]);
  useEffect(() => {
    void load();
  }, [load, stamp]);

  const startCreate = async () => {
    const tree = flatFolders(await api.listFolders().catch(() => []));
    setFolders(tree);
    const def = folder && tree.some((f) => f.path === folder) ? folder : (tree[0]?.path ?? "");
    setCreating({ name: "", folder: def });
  };
  const create = async () => {
    if (!creating) return;
    const name = creating.name.trim() || "Notebook";
    try {
      const path = await api.createNotebook(creating.folder, name, newBookJson(name));
      setCreating(null);
      onChanged();
      onOpen(await api.getItem(path));
    } catch (err) {
      notify(errText(err), true);
    }
  };

  const setCover = async (it: Item) => {
    try {
      const raw = JSON.parse(await api.readText(it.path));
      const cover = COVERS[(COVERS.indexOf(raw.cover) + 1) % COVERS.length];
      await api.writeText(it.path, JSON.stringify({ ...raw, cover }));
      setList((l) => l?.map((x) => (x.path === it.path ? { ...x, accent: cover } : x)) ?? l);
    } catch (err) {
      notify(errText(err), true);
    }
  };

  // Grouped by the folder each notebook is in.
  const groups = useMemo(() => {
    const m = new Map<string, Item[]>();
    for (const it of list ?? []) {
      const f = parentOf(it.path);
      m.set(f, [...(m.get(f) ?? []), it]);
    }
    return [...m.entries()]
      .sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }))
      .map(([f, items]) => [f, items.sort((a, b) => b.modified - a.modified)] as const);
  }, [list]);

  return (
    <div className="todo-page nb-shelf-page">
      <header className="topbar">
        <div className="nav-btns">
          <button className="icon-btn mobile-only" onClick={onMenu} title="Folders">
            <Icon name="menu" />
          </button>
        </div>
        <h2 className="todo-title nb-title">
          <Icon name="book" size={20} /> Notebooks
        </h2>
        <span style={{ flex: 1 }} />
        <button className="btn primary" onClick={startCreate}>
          <Icon name="plus" size={15} /> New notebook
        </button>
      </header>
      <section className="content">
        {creating && (
          <form
            className="nb-create"
            onSubmit={(e) => {
              e.preventDefault();
              void create();
            }}
          >
            <input autoFocus placeholder="Notebook name" value={creating.name} onChange={(e) => setCreating({ ...creating, name: e.target.value })} />
            <label>
              <span>in</span>
              <select value={creating.folder} onChange={(e) => setCreating({ ...creating, folder: e.target.value })}>
                <option value="">All folders (top level)</option>
                {folders.map((f) => (
                  <option key={f.path} value={f.path}>
                    {"\u2003".repeat(f.depth) + f.name}
                  </option>
                ))}
              </select>
            </label>
            <button className="btn primary" type="submit">
              Create
            </button>
            <button className="btn ghost" type="button" onClick={() => setCreating(null)}>
              Cancel
            </button>
          </form>
        )}
        {list && list.length === 0 && !creating && (
          <div className="empty">
            <Icon name="book" size={40} />
            <h3>No notebooks yet</h3>
            <p>
              A notebook opens two pages at a time and you turn them like paper. It lives in one of your folders, next to your notes. Make one here, or with
              <b> New → Notebook</b> inside any folder.
            </p>
            <button className="btn primary" onClick={startCreate}>
              <Icon name="plus" size={15} /> New notebook
            </button>
          </div>
        )}
        {groups.map(([f, items]) => (
          <div key={f} className="nb-group">
            <button className="nb-section nb-group-head" onClick={() => onGoFolder(f)} title="Open this folder">
              <Icon name="folder" size={14} /> {f ? f.split("/").join(" › ") : "All folders"}
            </button>
            <div className="nb-shelf">
              {items.map((it) => (
                <div
                  key={it.path}
                  className="nb-cover"
                  style={{ "--cover": it.accent || COVERS[0] } as React.CSSProperties}
                  onClick={() => onOpen(it)}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    onItemMenu(it, e.clientX, e.clientY);
                  }}
                >
                  <div className="nb-cover-art">
                    <span className="nb-cover-label">{it.title}</span>
                  </div>
                  <div className="nb-cover-info">
                    <strong>{it.title}</strong>
                    <span className="muted">
                      {it.subtitle} · {formatDate(it.modified)}
                    </span>
                  </div>
                  <div className="nb-cover-actions" onClick={(e) => e.stopPropagation()}>
                    <button className="icon-btn small" onClick={() => setCover(it)} title="Change the cover colour">
                      <Icon name="palette" size={14} />
                    </button>
                    <button className="icon-btn small" onClick={(e) => onItemMenu(it, e.clientX, e.clientY)} title="Rename, move to another folder, delete…">
                      <Icon name="more" size={14} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        ))}
      </section>
    </div>
  );
}
