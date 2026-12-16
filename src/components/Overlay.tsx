// Screen overlays, shown in their own see-through windows over the whole screen (see overlay.rs).
//  - "draw": draw and highlight on top of whatever is on screen. The shortcut again (or Esc) closes it.
//  - "snip": pick part of a screen picture, see it zoomed to fill the screen, draw on it; closing
//    saves it into the vault's "Snips" folder as a picture.
import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { HL_COLORS, InkBar, PEN_COLORS, linePath, penPath, type Tool } from "./Ink";
import "../App.css";

type Pt = [number, number, number];
interface Mark {
  id: string;
  t: "pen" | "highlighter";
  c: string;
  w: number;
  p: Pt[];
}

const newId = () => Math.random().toString(36).slice(2, 10);
const close = () => invoke("close_overlay").catch(() => window.close());

/** Pen / highlighter / eraser state shared by both overlays. */
function useInk() {
  const [marks, setMarks] = useState<Mark[]>([]);
  const [tool, setToolState] = useState<Tool>("pen");
  const [penColor, setPenColor] = useState(PEN_COLORS[0]);
  const [hlColor, setHlColor] = useState(HL_COLORS[0]);
  const [width, setWidth] = useState(4);
  const color = tool === "highlighter" ? hlColor : penColor;
  const setColor = (c: string) => (tool === "highlighter" ? setHlColor(c) : setPenColor(c));
  const setTool = (t: Tool) => setToolState(t);
  return { marks, setMarks, tool, setTool, color, setColor, width, setWidth };
}
type Ink = ReturnType<typeof useInk>;

/** Keys while an overlay is open: P / H / E pick a tool, Ctrl+Z undoes. */
function useInkKeys(ink: Ink, onEscape: () => void) {
  const ref = useRef({ ink, onEscape });
  ref.current = { ink, onEscape };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const { ink, onEscape } = ref.current;
      const k = e.key.toLowerCase();
      if (e.key === "Escape") onEscape();
      else if ((e.ctrlKey || e.metaKey) && k === "z") {
        e.preventDefault();
        ink.setMarks((m) => m.slice(0, -1));
      } else if (!e.ctrlKey && !e.altKey && k === "p") ink.setTool("pen");
      else if (!e.ctrlKey && !e.altKey && k === "h") ink.setTool("highlighter");
      else if (!e.ctrlKey && !e.altKey && k === "e") ink.setTool("eraser");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}

function MarkPath({ m }: { m: Mark }) {
  return m.t === "highlighter" ? (
    <path d={linePath(m.p)} stroke={m.c} strokeWidth={m.w} strokeOpacity={0.38} fill="none" strokeLinecap="round" strokeLinejoin="round" />
  ) : (
    <path d={penPath(m.p, m.w)} fill={m.c} />
  );
}

/** The layer that takes the pointer and draws marks (coordinates relative to itself). */
function Sketch({ ink, className = "" }: { ink: Ink; className?: string }) {
  const svgRef = useRef<SVGSVGElement>(null);
  const [live, setLive] = useState<Mark | null>(null);
  const { marks, setMarks, tool, color, width } = ink;

  const pts = (e: React.PointerEvent): Pt[] => {
    const r = svgRef.current!.getBoundingClientRect();
    const evs = (e.nativeEvent as PointerEvent).getCoalescedEvents?.() ?? [e.nativeEvent];
    return (evs.length ? evs : [e.nativeEvent]).map((ev) => [ev.clientX - r.left, ev.clientY - r.top, ev.pointerType === "pen" ? ev.pressure || 0.5 : 0.5]);
  };
  const erase = (list: Pt[]) =>
    setMarks((all) => {
      const keep = all.filter((m) => !list.some(([x, y]) => m.p.some(([px, py]) => Math.hypot(px - x, py - y) < 10 + m.w)));
      return keep.length === all.length ? all : keep;
    });

  return (
    <svg
      ref={svgRef}
      className={`sketch tool-${tool} ${className}`}
      onPointerDown={(e) => {
        if (e.button > 0) return;
        e.preventDefault();
        (e.target as Element).setPointerCapture(e.pointerId);
        const p = pts(e).slice(-1);
        if (tool === "eraser") return erase(p);
        setLive({ id: newId(), t: tool, c: color, w: tool === "highlighter" ? width * 4 : width, p });
      }}
      onPointerMove={(e) => {
        if (!(e.buttons & 1)) return;
        if (tool === "eraser") return erase(pts(e));
        if (live) setLive((s) => (s ? { ...s, p: [...s.p, ...pts(e)] } : s));
      }}
      onPointerUp={() => {
        if (!live) return;
        const s = live;
        setLive(null);
        if (s.p.length < 2) s.p.push([s.p[0][0] + 0.5, s.p[0][1] + 0.5, s.p[0][2]]);
        setMarks((m) => [...m, s]);
      }}
      onPointerCancel={() => setLive(null)}
    >
      {marks.map((m) => (
        <MarkPath key={m.id} m={m} />
      ))}
      {live && <MarkPath m={live} />}
    </svg>
  );
}

function Bar({ ink, onDone, doneLabel, children }: { ink: Ink; onDone: () => void; doneLabel: string; children?: React.ReactNode }) {
  return (
    <div className="overlay-bar">
      <InkBar
        tool={ink.tool}
        setTool={ink.setTool}
        color={ink.color}
        setColor={ink.setColor}
        width={ink.width}
        setWidth={ink.setWidth}
        canUndo={ink.marks.length > 0}
        onUndo={() => ink.setMarks((m) => m.slice(0, -1))}
        onClear={() => ink.setMarks([])}
        onDone={onDone}
        doneLabel={doneLabel}
      >
        {children}
      </InkBar>
    </div>
  );
}

function DrawOverlay() {
  const ink = useInk();
  useInkKeys(ink, close);
  // Use screen: clicks go through to the apps underneath (videos, scrolling, moving windows);
  // marks stay on top and only the toolbar still takes the mouse.
  const [through, setThrough] = useState(false);
  const barRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const bar = barRef.current;
    if (!through || !bar) {
      invoke("overlay_pass_through", { bar: null }).catch(() => {});
      return;
    }
    const send = () => {
      const r = bar.getBoundingClientRect();
      invoke("overlay_pass_through", { bar: [r.left - 6, r.top - 6, r.right + 6, r.bottom + 6] }).catch(() => {});
    };
    send();
    const ro = new ResizeObserver(send);
    ro.observe(bar);
    return () => ro.disconnect();
  }, [through]);

  return (
    <div className={`screen-overlay draw-mode ${through ? "through" : ""}`}>
      <Sketch ink={ink} className={through ? "off" : ""} />
      <div ref={barRef} className="overlay-bar">
        <InkBar
          tool={ink.tool}
          setTool={(t) => (setThrough(false), ink.setTool(t))}
          color={ink.color}
          setColor={ink.setColor}
          width={ink.width}
          setWidth={ink.setWidth}
          canUndo={ink.marks.length > 0}
          onUndo={() => ink.setMarks((m) => m.slice(0, -1))}
          onClear={() => ink.setMarks([])}
          onDone={close}
          doneLabel="Close"
        >
          <div className="ink-group mode-switch">
            <button className={!through ? "on" : ""} onClick={() => setThrough(false)} title="Draw on the screen">
              Draw
            </button>
            <button
              className={through ? "on" : ""}
              onClick={() => setThrough(true)}
              title="Use the screen: click, scroll and play videos underneath while your marks stay on top"
            >
              Use screen
            </button>
          </div>
        </InkBar>
      </div>
    </div>
  );
}

// ---------- snip ----------

type Rect = { x: number; y: number; w: number; h: number };
const norm = (a: [number, number], b: [number, number]): Rect => ({
  x: Math.min(a[0], b[0]),
  y: Math.min(a[1], b[1]),
  w: Math.abs(a[0] - b[0]),
  h: Math.abs(a[1] - b[1]),
});

function snipName() {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `Snip ${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}.${p(d.getMinutes())}.${p(d.getSeconds())}`;
}

function SnipOverlay() {
  const ink = useInk();
  const shotRef = useRef<HTMLCanvasElement>(null);
  const viewRef = useRef<HTMLCanvasElement>(null);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");
  const [drag, setDrag] = useState<{ a: [number, number]; b: [number, number] } | null>(null);
  /** The picked part, at screen resolution, and where it is shown zoomed. */
  const [crop, setCrop] = useState<{ canvas: HTMLCanvasElement; box: Rect } | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    invoke<ArrayBuffer>("overlay_shot")
      .then((buf) => {
        const dv = new DataView(buf);
        const w = dv.getUint32(0, true);
        const h = dv.getUint32(4, true);
        const c = shotRef.current!;
        c.width = w;
        c.height = h;
        c.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(buf, 8, w * h * 4), w, h), 0, 0);
        setLoaded(true);
      })
      .catch((err) => setError(String(err)));
  }, []);

  const pick = (r: Rect) => {
    const shot = shotRef.current!;
    const sx = shot.width / window.innerWidth;
    const sy = shot.height / window.innerHeight;
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(r.w * sx));
    canvas.height = Math.max(1, Math.round(r.h * sy));
    canvas.getContext("2d")!.drawImage(shot, r.x * sx, r.y * sy, canvas.width, canvas.height, 0, 0, canvas.width, canvas.height);
    // Zoom it to fill the screen (leaving room for the tools), keeping its shape.
    const top = 72;
    const pad = 24;
    const availW = window.innerWidth - pad * 2;
    const availH = window.innerHeight - top - pad;
    const scale = Math.min(availW / r.w, availH / r.h);
    const w = r.w * scale;
    const h = r.h * scale;
    ink.setMarks([]);
    setCrop({ canvas, box: { x: (window.innerWidth - w) / 2, y: top + (availH - h) / 2, w, h } });
  };

  // Draw the zoomed picture once it is picked.
  useEffect(() => {
    const v = viewRef.current;
    if (!crop || !v) return;
    const dpr = window.devicePixelRatio || 1;
    v.width = Math.round(crop.box.w * dpr);
    v.height = Math.round(crop.box.h * dpr);
    const ctx = v.getContext("2d")!;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(crop.canvas, 0, 0, v.width, v.height);
  }, [crop]);

  const save = useCallback(async () => {
    if (!crop || saving) return;
    setSaving(true);
    try {
      const dpr = window.devicePixelRatio || 1;
      const out = document.createElement("canvas");
      out.width = Math.round(crop.box.w * dpr);
      out.height = Math.round(crop.box.h * dpr);
      const ctx = out.getContext("2d")!;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(crop.canvas, 0, 0, out.width, out.height);
      ctx.scale(dpr, dpr);
      for (const m of ink.marks) {
        if (m.t === "highlighter") {
          ctx.save();
          ctx.globalAlpha = 0.38;
          ctx.strokeStyle = m.c;
          ctx.lineWidth = m.w;
          ctx.lineCap = "round";
          ctx.lineJoin = "round";
          ctx.stroke(new Path2D(linePath(m.p)));
          ctx.restore();
        } else {
          ctx.fillStyle = m.c;
          ctx.fill(new Path2D(penPath(m.p, m.w)));
        }
      }
      const blob = await new Promise<Blob | null>((res) => out.toBlob(res, "image/png"));
      if (!blob) throw new Error("Could not make the picture");
      await invoke("save_snip", new Uint8Array(await blob.arrayBuffer()), { headers: { "x-name": encodeURIComponent(snipName()) } });
      close();
    } catch (err) {
      setSaving(false);
      setError(String(err));
    }
  }, [crop, saving, ink.marks]);

  // Esc / the snip shortcut again: save when a part is picked, otherwise cancel.
  const finish = useRef(() => {});
  finish.current = () => (crop ? void save() : void close());
  useInkKeys(ink, () => finish.current());
  useEffect(() => {
    const off = listen("overlay-toggle", () => finish.current());
    return () => void off.then((f) => f());
  }, []);

  const sel = drag ? norm(drag.a, drag.b) : null;
  return (
    <div className="screen-overlay snip-mode">
      <canvas ref={shotRef} className="snip-shot" style={{ visibility: crop ? "hidden" : "visible" }} />
      {!crop && loaded && (
        <div
          className="snip-select"
          onPointerDown={(e) => {
            if (e.button > 0) return;
            (e.target as Element).setPointerCapture(e.pointerId);
            setDrag({ a: [e.clientX, e.clientY], b: [e.clientX, e.clientY] });
          }}
          onPointerMove={(e) => drag && setDrag({ ...drag, b: [e.clientX, e.clientY] })}
          onPointerUp={() => {
            const r = sel;
            setDrag(null);
            if (r && r.w > 8 && r.h > 8) pick(r);
          }}
        >
          {sel && sel.w > 0 ? (
            <div className="snip-rect" style={{ left: sel.x, top: sel.y, width: sel.w, height: sel.h }}>
              <span>
                {Math.round(sel.w)} × {Math.round(sel.h)}
              </span>
            </div>
          ) : (
            <div className="snip-dim" />
          )}
          {!drag && <div className="snip-hint">Drag over the part you want to zoom in on · Esc to cancel</div>}
        </div>
      )}
      {crop && (
        <>
          <div className="snip-backdrop" />
          <div className="snip-view" style={{ left: crop.box.x, top: crop.box.y, width: crop.box.w, height: crop.box.h }}>
            <canvas ref={viewRef} />
            <Sketch ink={ink} />
          </div>
          <Bar ink={ink} onDone={() => void save()} doneLabel={saving ? "Saving…" : "Save to Vault"}>
            <div className="ink-group">
              <button onClick={() => (setCrop(null), ink.setMarks([]))} title="Pick a different part">
                Pick again
              </button>
              <button onClick={close} title="Close without saving">
                Discard
              </button>
            </div>
          </Bar>
        </>
      )}
      {error && <div className="toast error">{error}</div>}
    </div>
  );
}

export function Overlay({ kind }: { kind: "draw" | "snip" }) {
  return kind === "snip" ? <SnipOverlay /> : <DrawOverlay />;
}
