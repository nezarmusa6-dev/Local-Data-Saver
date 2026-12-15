import { useEffect, useState, type KeyboardEvent } from "react";
import { api, errText } from "../api";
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

export function HotkeyPanel({ onClose, onSaved }: { onClose: () => void; onSaved: (msg: string) => void }) {
  const [current, setCurrent] = useState<string | null>(null);
  const [picked, setPicked] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.getHotkey().then(setCurrent).catch(() => setCurrent(""));
  }, []);

  const save = async (keys: string) => {
    setBusy(true);
    setError("");
    try {
      await api.setHotkey(keys);
      onSaved(keys ? `Press ${keys} anywhere to open Vault` : "Shortcut turned off");
      onClose();
    } catch (err) {
      setError(errText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title="Open-Vault shortcut" onClose={onClose}>
      <p className="confirm-text">
        Press these keys anywhere in Windows to bring Vault to the front, or to start it when it's closed.
      </p>
      <p className="confirm-text">
        Current: <b>{current === null ? "…" : current || "Off"}</b>
      </p>
      <label className="field">
        <span>New shortcut</span>
        <input
          readOnly
          autoFocus
          value={picked}
          placeholder="Click here and press the new keys (e.g. Ctrl+Alt+V)"
          onKeyDown={(e) => {
            if (e.key === "Escape" || e.key === "Tab") return;
            e.preventDefault();
            const combo = comboFromEvent(e);
            if (!combo) return;
            if (!e.ctrlKey && !e.altKey) return setError("Include Ctrl or Alt, so normal typing isn't affected");
            setError("");
            setPicked(combo);
          }}
        />
      </label>
      {error && <div className="form-error">{error}</div>}
      <div className="form-actions">
        {current && (
          <button className="btn ghost" disabled={busy} onClick={() => save("")}>
            Turn off
          </button>
        )}
        <button className="btn ghost" onClick={onClose}>
          Cancel
        </button>
        <button className="btn primary" disabled={busy || !picked} onClick={() => save(picked)}>
          Save
        </button>
      </div>
    </Modal>
  );
}
