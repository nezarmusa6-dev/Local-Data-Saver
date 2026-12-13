// Long-press (touch) to open an item's menu — the phone's stand-in for right-click.
import type { PointerEvent as ReactPointerEvent } from "react";

let firedAt = 0;

/** Call from onClick: true (once) if this click is the tail of a long-press and should be ignored. */
export function consumeLongPress(): boolean {
  const hit = Date.now() - firedAt < 700;
  if (hit) firedAt = 0;
  return hit;
}

export function startLongPress(e: ReactPointerEvent, fire: (x: number, y: number) => void, ms = 480) {
  if (e.pointerType === "mouse") return;
  const x = e.clientX;
  const y = e.clientY;
  const cleanup = () => {
    window.clearTimeout(timer);
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", cleanup);
    window.removeEventListener("pointercancel", cleanup);
    window.removeEventListener("scroll", cleanup, true);
  };
  const move = (ev: PointerEvent) => {
    if (Math.hypot(ev.clientX - x, ev.clientY - y) > 10) cleanup();
  };
  const timer = window.setTimeout(() => {
    cleanup();
    firedAt = Date.now();
    navigator.vibrate?.(12);
    fire(x, y);
  }, ms);
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", cleanup);
  window.addEventListener("pointercancel", cleanup);
  window.addEventListener("scroll", cleanup, true);
}
