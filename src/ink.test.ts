import { describe, expect, it } from "vitest";
import { inkComment, splitInk, type Stroke } from "./components/Ink";

const stroke = (a: string): Stroke => ({ id: "s" + a, a, t: "pen", c: "#f06272", w: 4, p: [[1, 2, 0.5], [3, -4, 0.5]] });

describe("ink storage", () => {
  it("round-trips strokes through the saved note", () => {
    const html = '<p data-ink-id="abc">Hello</p>';
    const saved = html + inkComment([stroke("abc")]);
    const back = splitInk(saved);
    expect(back.html).toBe(html);
    expect(back.strokes).toEqual([stroke("abc")]);
  });

  it("drops marks whose paragraph was deleted, and ignores notes without ink", () => {
    const saved = '<p data-ink-id="keep">a</p>' + inkComment([stroke("keep"), stroke("gone")]);
    expect(splitInk(saved).strokes.map((s) => s.a)).toEqual(["keep"]);
    expect(splitInk("<p>plain</p>")).toEqual({ html: "<p>plain</p>", strokes: [] });
    expect(inkComment([])).toBe("");
  });

  it("never puts a '>' or '--' inside the comment", () => {
    const tricky = { ...stroke("x"), c: "a>b--c" };
    const c = inkComment([tricky]);
    const inner = c.slice(c.indexOf("<!--") + 4, c.lastIndexOf("-->"));
    expect(inner).not.toContain(">");
    expect(inner).not.toContain("--");
    expect(splitInk('<p data-ink-id="x">t</p>' + c).strokes[0].c).toBe("a>b--c");
  });
});
