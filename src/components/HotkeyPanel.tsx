import { useEffect, useState, type KeyboardEvent } from "react";
import { api, errText, type HotkeyAction } from "../api";
import { Modal } from "./Modals";

/** Turns a key press into "Ctrl+Alt+V" text, or null while only modifiers are held. */
export function comboFromEvent(e: Pick<KeyboardEvent, "code" | "ctrlKey" | "altKey" | "shiftKey">): string | null {
  const c = e.code;
  const key = /^Key[A-Z]$/.test(c)
    ? c.slice(3)
    : /^Digit\d$/.test(c)
      ? c.slice(5)
      : /^F([1-9]|1[0-2])$/.test(c) || c === "Space"
        ? c
        : null;
  if (!key) return null;
  return [e.ctrlKey && "Ctrl", e.altKey && "Alt", e.shiftKey && "Shift", key].filter(Boolean).join("+");
}

const ACTIONS: { key: HotkeyAction; label: string; help: string }[] = [
  { key: "open", label: "Open Vault", help: "Brings Vault to the front, or starts it when it's closed." },
  {
    key: "draw",
    label: "Draw on screen",
    help: "Draw and highlight over anything on screen. Press it again to wipe the marks and close.",
  },
  {
    key: "snip",
    label: "Snip and draw",
    help: "Pick part of the screen, see it zoomed to full screen and draw on it. Closing saves it to the “Snips” folder.",
  },
];

export function HotkeyPanel({ onClose, onSaved }: { onClose: () => void; onSaved: (msg: string) => void }) {
  const [keys, setKeys] = useState<Record<HotkeyAction, string> | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [background, setBackground] = useState<boolean | null>(null);

  useEffect(() => {
    api.getHotkeys().then(setKeys).catch(() => setKeys({ open: "", draw: "", snip: "" }));
    api.getBackground().then(setBackground).catch(() => setBackground(null));
  }, []);

  const toggleBackground = async (on: boolean) => {
    setError("");
    try {
      await api.setBackground(on);
      setBackground(on);
    } catch (err) {
      setError(errText(err));
    }
  };

  const save = async (action: HotkeyAction, combo: string) => {
    if (!keys || keys[action] === combo) return;
    setBusy(true);
    setError("");
    try {
      await api.setActionHotkey(action, combo);
      setKeys({ ...keys, [action]: combo });
      const label = ACTIONS.find((a) => a.key === action)!.label;
      onSaved(combo ? `${label}: press ${combo} anywhere` : `${label} shortcut turned off`);
    } catch (err) {
      setError(errText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title="Shortcuts" onClose={onClose}>
      <p className="confirm-text">These work anywhere in Windows. Click a box and press the new keys (include Ctrl or Alt).</p>
      {ACTIONS.map((a) => (
        <label className="field hotkey-row" key={a.key}>
          <span>
            {a.label}
            <small>{a.help}</small>
          </span>
          <div className="inline">
            <input
              readOnly
              disabled={busy || !keys}
              value={keys ? keys[a.key] || "Off" : "…"}
              placeholder="Press the keys"
              onKeyDown={(e) => {
                if (e.key === "Escape" || e.key === "Tab") return;
                e.preventDefault();
                const combo = comboFromEvent(e);
                if (!combo) return;
                if (!e.ctrlKey && !e.altKey) return setError("Include Ctrl or Alt, so normal typing isn't affected");
                void save(a.key, combo);
              }}
            />
            {keys?.[a.key] && (
              <button className="btn ghost" disabled={busy} onClick={(e) => (e.preventDefault(), void save(a.key, ""))}>
                Turn off
              </button>
            )}
          </div>
        </label>
      ))}
      {background !== null && (
        <label className="check-row">
          <input type="checkbox" checked={background} onChange={(e) => void toggleBackground(e.target.checked)} />
          <span>
            Keep Vault ready in the background
            <small>
              Starts with Windows and stays in the tray when you close the window, so the shortcuts work instantly.
              Quit from the tray icon.
            </small>
          </span>
        </label>
      )}
      {error && <div className="form-error">{error}</div>}
      <div className="form-actions">
        <button className="btn primary" onClick={onClose}>
          Done
        </button>
      </div>
    </Modal>
  );
}
