import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { Extension, type Editor } from "@tiptap/core";
import { getStroke } from "perfect-freehand";
import { Icon } from "../icons";

/**
 * Ink: draw and highlight directly on a note.
 *
 * Each stroke is pinned to the top-level block (paragraph, heading, list, …) it was drawn on, by a
 * `data-ink-id` on that block, with its points measured from that block's top. When text is added
 * above, the block moves down and its marks move with it.
 *
 * Strokes are saved at the end of the note file as `<!--vault-ink:[…]-->`: invisible to other apps,
 * skipped by search, and kept by note history and backups.
 */

export type Tool = "pen" | "highlighter" | "eraser";
export interface Stroke {
  id: string;
  /** data-ink-id of the block it is pinned to. */
  a: string;
  t: "pen" | "highlighter";
  c: string;
  w: number;
  /** Points [x, y, pressure], x from the editor's left edge, y from the block's top. */
  p: [number, number, number][];
}

const INK_RE = /<!--vault-ink:([\s\S]*?)-->\s*$/;

/** Splits a saved note into its HTML and its ink. */
export function splitInk(html: string): { html: string; strokes: Stroke[] } {
  const m = INK_RE.exec(html);
  if (!m) return { html, strokes: [] };
  let strokes: Stroke[] = [];
  try {
    strokes = JSON.parse(m[1]);
  } catch {
    strokes = [];
  }
  const body = html.slice(0, m.index).replace(/\s+$/, "");
  // Drop marks whose block no longer exists (deleted while the note was closed).
  return { html: body, strokes: strokes.filter((s) => body.includes(`data-ink-id="${s.a}"`)) };
}

/** The ink comment to append when saving ("" when there is none). */
export function inkComment(strokes: Stroke[]): string {
  if (!strokes.length) return "";
  // No ">" may appear inside an HTML comment's text; JSON never needs a literal one.
  return `\n<!--vault-ink:${JSON.stringify(strokes).replace(/>/g, "\\u003e").replace(/--/g, "-\\u002d")}-->`;
}

const BLOCKS = ["paragraph", "heading", "bulletList", "orderedList", "taskList", "blockquote", "codeBlock", "table", "details", "image", "fileAttachment", "horizontalRule"];

/** Gives top-level blocks an `inkId` attribute (saved as data-ink-id) that strokes pin to. */
export const InkAnchors = Extension.create({
  name: "inkAnchors",
  addGlobalAttributes() {
    return [
      {
        types: BLOCKS,
        attributes: {
          inkId: {
            default: null,
            // A new paragraph made by pressing Enter must not share the marks of the one it split from.
            keepOnSplit: false,
            parseHTML: (el: HTMLElement) => el.getAttribute("data-ink-id"),
            renderHTML: (a: Record<string, unknown>) => (a.inkId ? { "data-ink-id": a.inkId } : {}),
          },
        },
      },
    ];
  },
});

const newId = () => Math.random().toString(36).slice(2, 10);

/** Smooth outline of a pen stroke, as an SVG path. */
export function penPath(points: [number, number, number][], size: number): string {
  const outline = getStroke(points, { size, thinning: 0.55, smoothing: 0.6, streamline: 0.45, simulatePressure: points.every((p) => p[2] === 0.5) });
  if (!outline.length) return "";
  const d = outline.reduce(
    (acc, [x0, y0], i, arr) => {
      const [x1, y1] = arr[(i + 1) % arr.length];
      acc.push(x0.toFixed(1), y0.toFixed(1), ((x0 + x1) / 2).toFixed(1), ((y0 + y1) / 2).toFixed(1));
      return acc;
    },
    ["M", ...outline[0].map((v) => v.toFixed(1)), "Q"],
  );
  return d.join(" ") + " Z";
}

/** A highlighter line: straight-ish polyline with round ends. */
export function linePath(points: [number, number, number][]): string {
  if (!points.length) return "";
  return points.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`).join(" ");
}

export const PEN_COLORS = ["#f06272", "#5aa9ff", "#4fd1a1", "#f2c94c", "#b18cff", "#e7e9ee", "#1f2328"];
export const HL_COLORS = ["#ffe066", "#7ef0b8", "#7cc4ff", "#ff9ec0", "#ffb86b", "#c3a2ff"];

interface Props {
  editor: Editor;
  strokes: Stroke[];
  onChange: (next: Stroke[]) => void;
  active: boolean;
  tool: Tool;
  color: string;
  width: number;
}

/** The drawing layer over the editor. Shows the marks always; takes the pointer only while inking. */
export function InkLayer({ editor, strokes, onChange, active, tool, color, width }: Props) {
  const svgRef = useRef<SVGSVGElement>(null);
  const [tops, setTops] = useState<Record<string, number>>({});
  const [height, setHeight] = useState(0);
  const [live, setLive] = useState<Stroke | null>(null);
  const strokesRef = useRef(strokes);
  strokesRef.current = strokes;

  /** Where each pinned block is now, measured from the editor's top. */
  const measure = useCallback(() => {
    const root = editor.view.dom as HTMLElement;
    const svg = svgRef.current;
    if (!svg) return;
    const origin = svg.getBoundingClientRect().top;
    const next: Record<string, number> = {};
    root.querySelectorAll<HTMLElement>(":scope > [data-ink-id]").forEach((el) => {
      next[el.dataset.inkId!] = el.getBoundingClientRect().top - origin;
    });
    setTops(next);
    setHeight(root.getBoundingClientRect().bottom - origin);
  }, [editor]);

  useLayoutEffect(() => {
    measure();
    const root = editor.view.dom as HTMLElement;
    const ro = new ResizeObserver(measure);
    ro.observe(root);
    editor.on("update", measure);
    // Pictures change height when they finish loading.
    root.addEventListener("load", measure, true);
    return () => {
      ro.disconnect();
      editor.off("update", measure);
      root.removeEventListener("load", measure, true);
    };
  }, [editor, measure]);

  /** The top-level block at height y, giving it an ink id if it has none. Returns [id, blockTop]. */
  const anchorAt = (y: number): [string, number] | null => {
    const { state, view } = editor;
    const origin = svgRef.current!.getBoundingClientRect().top;
    const topOf = (el: HTMLElement) => el.getBoundingClientRect().top - origin;
    let best: { pos: number; dom: HTMLElement; id: string | null } | null = null;
    let bestDist = Infinity;
    state.doc.forEach((node, pos) => {
      const dom = view.nodeDOM(pos) as HTMLElement | null;
      if (!dom || !(dom instanceof HTMLElement)) return;
      const top = topOf(dom);
      const bottom = top + dom.getBoundingClientRect().height;
      const dist = y < top ? top - y : y > bottom ? y - bottom : 0;
      if (dist < bestDist) {
        bestDist = dist;
        best = { pos, dom, id: (node.attrs.inkId as string | null) ?? null };
      }
    });
    if (!best) return null;
    const b = best as { pos: number; dom: HTMLElement; id: string | null };
    // Measure first: labelling the block below redraws it, and the old element is then detached.
    const top = topOf(b.dom);
    let id = b.id;
    if (!id) {
      id = newId();
      const node = state.doc.nodeAt(b.pos);
      if (!node) return null;
      // Not an edit you'd want Ctrl+Z to undo: it only labels the block.
      view.dispatch(state.tr.setNodeMarkup(b.pos, undefined, { ...node.attrs, inkId: id }).setMeta("addToHistory", false));
    }
    return [id, top];
  };

  const pointFrom = (e: React.PointerEvent): [number, number, number] => {
    const r = svgRef.current!.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top, e.pointerType === "pen" ? e.pressure || 0.5 : 0.5];
  };

  const eraseAt = (x: number, y: number) => {
    const radius = 10;
    const keep = strokesRef.current.filter((s) => {
      const top = tops[s.a];
      if (top === undefined) return true;
      return !s.p.some(([px, py]) => Math.hypot(px - x, py + top - y) < radius + s.w);
    });
    if (keep.length !== strokesRef.current.length) onChange(keep);
  };

  const onDown = (e: React.PointerEvent) => {
    if (!active || e.button > 0) return;
    e.preventDefault();
    (e.target as Element).setPointerCapture(e.pointerId);
    const pt = pointFrom(e);
    if (tool === "eraser") return eraseAt(pt[0], pt[1]);
    setLive({ id: newId(), a: "", t: tool, c: color, w: tool === "highlighter" ? width * 4 : width, p: [pt] });
  };

  const onMove = (e: React.PointerEvent) => {
    if (!active || !(e.buttons & 1)) return;
    const events = (e.nativeEvent as PointerEvent).getCoalescedEvents?.() ?? [e.nativeEvent];
    if (tool === "eraser") {
      const r = svgRef.current!.getBoundingClientRect();
      for (const ev of events) eraseAt(ev.clientX - r.left, ev.clientY - r.top);
      return;
    }
    if (!live) return;
    const r = svgRef.current!.getBoundingClientRect();
    const pts = events.map((ev): [number, number, number] => [ev.clientX - r.left, ev.clientY - r.top, ev.pointerType === "pen" ? ev.pressure || 0.5 : 0.5]);
    setLive((s) => (s ? { ...s, p: [...s.p, ...pts] } : s));
  };

  const onUp = () => {
    if (!live) return;
    const s = live;
    setLive(null);
    if (s.p.length < 2) s.p.push([s.p[0][0] + 0.5, s.p[0][1] + 0.5, s.p[0][2]]);
    const anchor = anchorAt(s.p[0][1]);
    if (!anchor) return;
    const [id, top] = anchor;
    onChange([...strokesRef.current, { ...s, a: id, p: s.p.map(([x, y, pr]) => [Math.round(x * 10) / 10, Math.round((y - top) * 10) / 10, pr]) }]);
    requestAnimationFrame(measure);
  };

  const render = (s: Stroke, dy: number) =>
    s.t === "highlighter" ? (
      <path key={s.id} d={linePath(s.p)} transform={`translate(0 ${dy})`} stroke={s.c} strokeWidth={s.w} strokeOpacity={0.38} fill="none" strokeLinecap="round" strokeLinejoin="round" />
    ) : (
      <path key={s.id} d={penPath(s.p, s.w)} transform={`translate(0 ${dy})`} fill={s.c} />
    );

  return (
    <svg
      ref={svgRef}
      className={`ink-layer ${active ? `inking tool-${tool}` : ""}`}
      style={{ height: Math.max(height, 0) }}
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={onUp}
    >
      {strokes.map((s) => (tops[s.a] === undefined ? null : render(s, tops[s.a])))}
      {live && render(live, 0)}
    </svg>
  );
}

/** Tools shown above the note while inking. */
export function InkBar({
  tool,
  setTool,
  color,
  setColor,
  width,
  setWidth,
  canUndo,
  onUndo,
  onClear,
  onDone,
  doneLabel = "Done",
  children,
}: {
  tool: Tool;
  setTool: (t: Tool) => void;
  color: string;
  setColor: (c: string) => void;
  width: number;
  setWidth: (w: number) => void;
  canUndo: boolean;
  onUndo: () => void;
  onClear: () => void;
  onDone: () => void;
  doneLabel?: string;
  /** Extra buttons shown before Done. */
  children?: React.ReactNode;
}) {
  const colors = tool === "highlighter" ? HL_COLORS : PEN_COLORS;
  return (
    <div className="ink-bar" onMouseDown={(e) => e.preventDefault()}>
      <div className="ink-group">
        <button className={tool === "pen" ? "on" : ""} onClick={() => setTool("pen")} title="Pen">
          <Icon name="pen" size={16} /> Pen
        </button>
        <button className={tool === "highlighter" ? "on" : ""} onClick={() => setTool("highlighter")} title="Highlighter">
          <Icon name="highlight" size={16} /> Highlighter
        </button>
        <button className={tool === "eraser" ? "on" : ""} onClick={() => setTool("eraser")} title="Eraser: drag over marks to remove them">
          <Icon name="eraser" size={16} /> Eraser
        </button>
      </div>
      {tool !== "eraser" && (
        <>
          <div className="ink-group colors">
            {colors.map((c) => (
              <button key={c} className={`ink-color ${color === c ? "on" : ""}`} style={{ background: c }} onClick={() => setColor(c)} title={c} />
            ))}
          </div>
          <div className="ink-group">
            {[2, 4, 7].map((w) => (
              <button key={w} className={`ink-width ${width === w ? "on" : ""}`} onClick={() => setWidth(w)} title={["Thin", "Medium", "Thick"][[2, 4, 7].indexOf(w)]}>
                <span style={{ width: w + 2, height: w + 2 }} />
              </button>
            ))}
          </div>
        </>
      )}
      <div className="ink-group">
        <button onClick={onUndo} disabled={!canUndo} title="Undo the last mark (Ctrl Z)">
          <Icon name="undo" size={16} />
        </button>
        <button onClick={onClear} title="Remove all marks from this note">
          <Icon name="trash" size={16} />
        </button>
      </div>
      {children}
      <button className="ink-done" onClick={onDone}>
        {doneLabel}
      </button>
    </div>
  );
}
