// Pointer-based drag & drop for moving items between folders inside the app.
// (HTML5 drag events are taken over by Tauri's native file-drop on Windows, so we track the pointer ourselves.)
//
// Drop targets:
//   data-drop="<folder path>"   drop INTO that folder ("" = the vault's top level)
//   data-reorder="<folder path>" (sidebar rows) the top/bottom edge places a dragged folder BEFORE/AFTER it
import { useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { parentOf, type Kind } from "./api";

export interface DragTarget {
  path: string;
  title: string;
  kind: Kind;
  name: string;
}

export interface Place {
  ref: string;
  where: "before" | "after";
}

export interface DragState {
  target: DragTarget;
  x: number;
  y: number;
  dest: string | null;
  place: Place | null;
}

const EDGE = 0.3; // top/bottom 30% of a row = reorder zone

export function useDragMove(onDrop: (target: DragTarget, dest: string, place: Place | null) => void) {
  const [drag, setDrag] = useState<DragState | null>(null);
  const suppressClick = useRef(false);
  const onDropRef = useRef(onDrop);
  onDropRef.current = onDrop;

  const begin = (target: DragTarget, e: ReactPointerEvent) => {
    if (e.button !== 0) return;
    if (!(e.target instanceof Element)) return;
    if (e.target.closest("button, input, textarea, select, a, video, audio")) return;
    const sx = e.clientX;
    const sy = e.clientY;
    let active = false;
    let marked: { el: HTMLElement; cls: string } | null = null;
    let dest: string | null = null;
    let place: Place | null = null;

    const insideSelf = (p: string) => p === target.path || p.startsWith(target.path + "/");

    const mark = (el: HTMLElement | null, cls: string) => {
      if (marked?.el === el && marked?.cls === cls) return;
      marked?.el.classList.remove(marked.cls);
      marked = el ? { el, cls } : null;
      el?.classList.add(cls);
    };

    const move = (ev: PointerEvent) => {
      if (!active) {
        if (Math.hypot(ev.clientX - sx, ev.clientY - sy) < 6) return;
        active = true;
        document.body.classList.add("dragging-item");
      }
      const hit = document.elementFromPoint(ev.clientX, ev.clientY) as HTMLElement | null;
      dest = null;
      place = null;

      // Reordering among sibling folders (only folders have a custom order).
      const row = hit?.closest<HTMLElement>("[data-reorder]") ?? null;
      if (row && target.kind === "folder") {
        const ref = row.dataset.reorder!;
        const r = row.getBoundingClientRect();
        const ratio = r.height ? (ev.clientY - r.top) / r.height : 0.5;
        if ((ratio < EDGE || ratio > 1 - EDGE) && ref !== target.path && !insideSelf(ref)) {
          place = { ref, where: ratio < EDGE ? "before" : "after" };
          dest = parentOf(ref);
          mark(row, place.where === "before" ? "drop-before" : "drop-after");
        }
      }

      if (!place) {
        const el = hit?.closest<HTMLElement>("[data-drop]") ?? null;
        const d = el?.dataset.drop ?? null;
        const ok = d !== null && !insideSelf(d) && d !== parentOf(target.path);
        dest = ok ? d : null;
        mark(ok ? el : null, "drop-hover");
      }
      setDrag({ target, x: ev.clientX, y: ev.clientY, dest, place });
    };

    const finish = (commit: boolean) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancelPointer);
      window.removeEventListener("keydown", cancelKey);
      mark(null, "");
      document.body.classList.remove("dragging-item");
      if (!active) return;
      suppressClick.current = true;
      window.setTimeout(() => (suppressClick.current = false), 0);
      setDrag(null);
      if (commit && dest !== null) onDropRef.current(target, dest, place);
    };
    const up = () => finish(true);
    const cancelPointer = () => finish(false);
    const cancelKey = (ev: KeyboardEvent) => ev.key === "Escape" && finish(false);

    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancelPointer);
    window.addEventListener("keydown", cancelKey);
  };

  return { drag, begin, suppressClick };
}
