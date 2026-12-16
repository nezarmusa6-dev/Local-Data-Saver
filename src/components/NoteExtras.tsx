import { useEffect, useState } from "react";
import { api, errText, flushAll, formatSize, type Reminder, type Version } from "../api";
import { Modal } from "./Modals";

const pad = (n: number) => String(n).padStart(2, "0");
/** Value for <input type="datetime-local"> in local time. */
const toLocalInput = (ms: number) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
const when = (ms: number) =>
  new Date(ms).toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/** Earlier versions of a note: preview any of them and put it back. */
export function HistoryPanel({ path, onClose, onRestored }: { path: string; onClose: () => void; onRestored: () => void }) {
  const [versions, setVersions] = useState<Version[] | null>(null);
  const [picked, setPicked] = useState<number | null>(null);
  const [html, setHtml] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    // Save pending typing first, so the list reflects the latest state.
    flushAll()
      .then(() => api.noteVersions(path))
      .then((v) => {
        setVersions(v);
        if (v.length) setPicked(v[0].id);
      })
      .catch((err) => setError(errText(err)));
  }, [path]);

  useEffect(() => {
    if (picked === null) return;
    api.readVersion(path, picked).then(setHtml).catch((err) => setError(errText(err)));
  }, [path, picked]);

  const restore = async () => {
    if (picked === null) return;
    setBusy(true);
    try {
      await flushAll();
      await api.restoreVersion(path, picked);
      onRestored();
      onClose();
    } catch (err) {
      setError(errText(err));
      setBusy(false);
    }
  };

  return (
    <Modal title="Note history" onClose={onClose} wide>
      {versions === null ? (
        <p className="confirm-text">Loading…</p>
      ) : versions.length === 0 ? (
        <p className="confirm-text">
          No earlier versions yet. Vault keeps one each time you come back to edit this note (at most one every 10
          minutes), so they'll appear as you keep working on it.
        </p>
      ) : (
        <div className="history">
          <ul className="history-list">
            {versions.map((v) => (
              <li key={v.id}>
                <button className={picked === v.id ? "on" : ""} onClick={() => setPicked(v.id)}>
                  <b>{when(v.id)}</b>
                  <span>{formatSize(v.size)}</span>
                </button>
              </li>
            ))}
          </ul>
          {/* Sandboxed: an old version is shown, never run. */}
          <iframe className="history-preview" sandbox="" title="Version preview" srcDoc={previewDoc(html)} />
        </div>
      )}
      {error && <div className="form-error">{error}</div>}
      <div className="form-actions">
        <button className="btn ghost" onClick={onClose}>
          Close
        </button>
        {!!versions?.length && (
          <button className="btn primary" disabled={busy || picked === null} onClick={restore}>
            Restore this version
          </button>
        )}
      </div>
      {!!versions?.length && (
        <p className="hint-text">Restoring keeps the note as it is now in the history too, so you can switch back.</p>
      )}
    </Modal>
  );
}

const previewDoc = (html: string) =>
  `<!doctype html><meta charset="utf-8"><style>
    body{font:15px/1.6 "Segoe UI",sans-serif;color:#e7e9ee;background:#14161c;margin:16px}
    img{max-width:100%;height:auto}a{color:#7c8cff}table{border-collapse:collapse}td,th{border:1px solid #333;padding:4px 8px}
    [data-file]{display:inline-block;border:1px solid #333;border-radius:8px;padding:6px 10px;margin:4px 0}
    [data-file] span{margin-right:8px}
  </style>${html.replace(/^\s*<meta charset="utf-8">/i, "")}`;

/** Set, see and cancel reminders for one item. */
export function ReminderPanel({ path, title, onClose, onSaved }: { path: string; title: string; onClose: () => void; onSaved: (msg: string) => void }) {
  const [list, setList] = useState<Reminder[]>([]);
  const [at, setAt] = useState(() => toLocalInput(Date.now() + 60 * 60 * 1000));
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const load = () => api.listReminders(path).then(setList).catch((err) => setError(errText(err)));
  useEffect(() => {
    api.listReminders(path).then(setList).catch((err) => setError(errText(err)));
  }, [path]);

  const preset = (fn: (d: Date) => void) => {
    const d = new Date();
    d.setSeconds(0, 0);
    fn(d);
    setAt(toLocalInput(d.getTime()));
  };

  const save = async () => {
    const ms = new Date(at).getTime();
    if (!at || Number.isNaN(ms)) return setError("Pick a date and time");
    if (ms <= Date.now()) return setError("Pick a time in the future");
    try {
      await api.addReminder(path, ms, message);
      onSaved(`Reminder set for ${when(ms)}`);
      onClose();
    } catch (err) {
      setError(errText(err));
    }
  };

  return (
    <Modal title={`Remind me about “${title}”`} onClose={onClose}>
      <div className="preset-row">
        <button className="btn ghost" onClick={() => preset((d) => d.setHours(d.getHours() + 1))}>
          In 1 hour
        </button>
        <button
          className="btn ghost"
          onClick={() => preset((d) => (d.getHours() >= 20 ? (d.setDate(d.getDate() + 1), d.setHours(20, 0)) : d.setHours(20, 0)))}
        >
          This evening
        </button>
        <button className="btn ghost" onClick={() => preset((d) => (d.setDate(d.getDate() + 1), d.setHours(9, 0)))}>
          Tomorrow 9:00
        </button>
        <button className="btn ghost" onClick={() => preset((d) => (d.setDate(d.getDate() + 7), d.setHours(9, 0)))}>
          Next week
        </button>
      </div>
      <label className="field">
        <span>When</span>
        <input type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} />
      </label>
      <label className="field">
        <span>Message (optional)</span>
        <input value={message} placeholder="e.g. Call the bank" onChange={(e) => setMessage(e.target.value)} />
      </label>
      {list.length > 0 && (
        <div className="reminder-list">
          <span className="muted">Already set</span>
          {list.map((r) => (
            <div key={r.id} className="reminder-row">
              <span>
                {when(r.at)}
                {r.message && ` · ${r.message}`}
              </span>
              <button
                className="btn ghost"
                onClick={() =>
                  api
                    .deleteReminder(r.id)
                    .then(load)
                    .catch((err) => setError(errText(err)))
                }
              >
                Cancel
              </button>
            </div>
          ))}
        </div>
      )}
      {error && <div className="form-error">{error}</div>}
      <p className="hint-text">Windows shows a notification at that time while Vault is running (it runs in the tray).</p>
      <div className="form-actions">
        <button className="btn ghost" onClick={onClose}>
          Close
        </button>
        <button className="btn primary" onClick={save}>
          Set reminder
        </button>
      </div>
    </Modal>
  );
}
