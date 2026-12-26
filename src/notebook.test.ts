import { describe, expect, it } from "vitest";
import { hitMark, indexEntries, type NbPage } from "./components/NotebookPage";
import { buildPdf } from "./notebookPdf";

const page = (texts: Partial<NbPage["texts"][number]>[]): NbPage => ({
  id: Math.random().toString(36),
  paper: "ruled",
  marks: [],
  texts: texts.map((t, i) => ({ id: `t${i}${Math.random()}`, x: 0, y: 0, w: 100, text: "", size: 18, c: "auto", level: 0, ...t })),
});

describe("notebook index", () => {
  it("lists titles and sub-titles in page order, top to bottom, skipping plain text", () => {
    const e = indexEntries({
      pages: [
        page([{ text: "Later", level: 2, y: 300 }, { text: "Intro", level: 1, y: 40 }, { text: "body", level: 0 }]),
        page([{ text: "  ", level: 1 }]),
        page([{ text: "Chapter 2\nmore", level: 1, y: 10 }]),
      ],
    });
    expect(e.map((x) => [x.text, x.page, x.level])).toEqual([
      ["Intro", 1, 1],
      ["Later", 1, 2],
      ["Chapter 2", 3, 1],
    ]);
  });
});

describe("eraser", () => {
  it("hits a line near its middle and misses far away", () => {
    const m = { id: "a", t: "line" as const, c: "auto", w: 2, p: [[0, 0, 0.5], [100, 0, 0.5]] as [number, number, number][] };
    expect(hitMark(m, 50, 5, 8)).toBe(true);
    expect(hitMark(m, 50, 40, 8)).toBe(false);
  });
  it("hits a rectangle on its edge, not in its middle", () => {
    const m = { id: "r", t: "rect" as const, c: "auto", w: 2, p: [[0, 0, 0.5], [100, 100, 0.5]] as [number, number, number][] };
    expect(hitMark(m, 100, 50, 4)).toBe(true);
    expect(hitMark(m, 50, 50, 4)).toBe(false);
  });
});

describe("pdf", () => {
  it("writes a PDF whose xref points at each object", () => {
    const jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
    const bytes = buildPdf([jpg, jpg], 4, 4, 560, 780);
    const text = new TextDecoder("latin1").decode(bytes);
    expect(text.startsWith("%PDF-1.4")).toBe(true);
    expect(text).toContain("/Count 2");
    const xref = Number(/startxref\n(\d+)/.exec(text)![1]);
    expect(text.slice(xref, xref + 4)).toBe("xref");
    const offsets = [...text.slice(xref).matchAll(/(\d{10}) 00000 n/g)].map((m) => Number(m[1]));
    expect(offsets).toHaveLength(8);
    offsets.forEach((o, i) => expect(text.slice(o).startsWith(`${i + 1} 0 obj`)).toBe(true));
  });
});

