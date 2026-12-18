// Paper backgrounds shared by notebook pages and whiteboards: plain, lined, ruled, grid, dots…
import type { CSSProperties } from "react";

export type Pattern = "none" | "lines" | "grid" | "dots" | "smallgrid";

export interface Paper {
  key: string;
  label: string;
  /** The paper colour. */
  base: string;
  /** Colour of the lines / dots. */
  ink: string;
  pattern: Pattern;
  /** Dark paper: ink defaults to light colours. */
  dark: boolean;
  /** A red margin line on the left (notebook pages only). */
  margin?: boolean;
  /** Spacing in px at 100% zoom. */
  step?: number;
}

export const PAPERS: Paper[] = [
  { key: "white", label: "White", base: "#ffffff", ink: "", pattern: "none", dark: false },
  { key: "cream", label: "Cream", base: "#fbf5e6", ink: "", pattern: "none", dark: false },
  { key: "black", label: "Black", base: "#16181d", ink: "", pattern: "none", dark: true },
  { key: "lined", label: "Lined", base: "#ffffff", ink: "#c9d6ea", pattern: "lines", dark: false, step: 32 },
  { key: "ruled", label: "Ruled + margin", base: "#ffffff", ink: "#b9cbe6", pattern: "lines", dark: false, margin: true, step: 32 },
  { key: "legal", label: "Yellow legal", base: "#fff7c2", ink: "#9cc3e0", pattern: "lines", dark: false, margin: true, step: 32 },
  { key: "lined-black", label: "Lined black", base: "#16181d", ink: "#33384a", pattern: "lines", dark: true, step: 32 },
  { key: "grid", label: "Grid", base: "#ffffff", ink: "#dde3ee", pattern: "grid", dark: false, step: 24 },
  { key: "graph", label: "Graph paper", base: "#fbfdff", ink: "#cfe0f0", pattern: "smallgrid", dark: false, step: 20 },
  { key: "grid-black", label: "Grid black", base: "#16181d", ink: "#2c3140", pattern: "grid", dark: true, step: 24 },
  { key: "dots", label: "Dotted", base: "#ffffff", ink: "#b8c0cf", pattern: "dots", dark: false, step: 24 },
  { key: "dots-black", label: "Dotted black", base: "#16181d", ink: "#3d4354", pattern: "dots", dark: true, step: 24 },
  { key: "blueprint", label: "Blueprint", base: "#1c3d6e", ink: "#2f5a96", pattern: "grid", dark: true, step: 24 },
  { key: "chalk", label: "Chalkboard", base: "#24372c", ink: "", pattern: "none", dark: true },
];

export const paperOf = (key: string | undefined): Paper => PAPERS.find((p) => p.key === key) ?? PAPERS[0];

/**
 * CSS for a paper. `scale` and `offset` let a pannable/zoomable canvas (the whiteboard) keep the
 * pattern locked to the drawing; `top` leaves a header gap above the first line (notebook pages).
 */
export function paperStyle(p: Paper, scale = 1, offset: [number, number] = [0, 0], opts: { top?: number; margin?: boolean } = {}): CSSProperties {
  const s = (p.step ?? 24) * scale;
  const [ox, oy] = offset;
  const layers: { img: string; size: string; pos: string; repeat?: string }[] = [];
  const line = Math.max(1, scale);
  if (p.pattern === "lines") {
    layers.push({
      img: `linear-gradient(to bottom, transparent ${s - line}px, ${p.ink} ${s - line}px)`,
      size: `100% ${s}px`,
      pos: `0 ${oy + (opts.top ?? 0)}px`,
    });
  } else if (p.pattern === "grid" || p.pattern === "smallgrid") {
    const g = (dir: "right" | "bottom") => `linear-gradient(to ${dir}, ${p.ink} ${line}px, transparent ${line}px)`;
    if (p.pattern === "smallgrid") {
      // Bold line every 5 squares.
      const big = s * 5;
      const strong = `color-mix(in srgb, ${p.ink} 55%, #5b86b8)`;
      layers.push({ img: `linear-gradient(to right, ${strong} ${line}px, transparent ${line}px)`, size: `${big}px ${big}px`, pos: `${ox}px ${oy}px` });
      layers.push({ img: `linear-gradient(to bottom, ${strong} ${line}px, transparent ${line}px)`, size: `${big}px ${big}px`, pos: `${ox}px ${oy}px` });
    }
    layers.push({ img: g("right"), size: `${s}px ${s}px`, pos: `${ox}px ${oy}px` });
    layers.push({ img: g("bottom"), size: `${s}px ${s}px`, pos: `${ox}px ${oy}px` });
  } else if (p.pattern === "dots") {
    const r = Math.max(1, 1.3 * scale);
    layers.push({
      img: `radial-gradient(circle at ${s / 2}px ${s / 2}px, ${p.ink} ${r}px, transparent ${r + 0.6}px)`,
      size: `${s}px ${s}px`,
      pos: `${ox - s / 2}px ${oy - s / 2}px`,
    });
  }
  if (p.margin && opts.margin) {
    layers.unshift({ img: `linear-gradient(to right, transparent 64px, #f2a0a8 64px, #f2a0a8 65.5px, transparent 65.5px)`, size: "100% 100%", pos: "0 0", repeat: "no-repeat" });
  }
  if (!layers.length) return { backgroundColor: p.base };
  return {
    backgroundColor: p.base,
    backgroundImage: layers.map((l) => l.img).join(", "),
    backgroundSize: layers.map((l) => l.size).join(", "),
    backgroundPosition: layers.map((l) => l.pos).join(", "),
    backgroundRepeat: layers.map((l) => l.repeat ?? "repeat").join(", "),
  };
}
