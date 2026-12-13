import { useCallback, useEffect, useRef, useState } from "react";
import { api, errText } from "../api";
import { Icon } from "../icons";

/** Stored in the vault's system folder, so it moves with the vault (and is hidden from the folder view). */
const TODO_FILE = ".vault/todos.json";
const DAY_MS = 24 * 60 * 60 * 1000;

export interface Todo {
  id: string;
  text: string;
  done: boolean;
  created: number;
  /** When it disappears (ms since epoch). null = stays until you delete it. */
  expires: number | null;
}

/** Turn whatever the user typed into milliseconds. Blank = no limit; anything else must be a positive number. */
export function parseDays(input: string): { ok: true; ms: number | null } | { ok: false } {
  const s = input.trim().replace(",", ".");
  if (!s) return { ok: true, ms: null };
  const n = Number(s);
  if (!Number.isFinite(n) || n <= 0) return { ok: false };
  return { ok: true, ms: n * DAY_MS };
}

export function timeLeft(expires: number, now: number): string {
  const ms = expires - now;
  if (ms <= 0) return "expiring";
  const min = Math.ceil(ms / 60000);
  if (min < 60) return `${min} min left`;
  const h = Math.ceil(ms / 3600000);
  if (h < 48) return `${h} h left`;
  const d = Math.ceil(ms / DAY_MS);
  return `${d} days left`;
}

export const dropExpired = (list: Todo[], now: number) => list.filter((t) => t.expires === null || t.expires > now);

async function loadTodos(): Promise<Todo[]> {
  try {
    const parsed = JSON.parse(await api.readText(TODO_FILE));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return []; // no file yet
  }
}

const daysLabel = (ms: number) => {
  const d = Math.round((ms / DAY_MS) * 100) / 100;
  return String(d);
};

export function TodoPage({ onMenu, notify }: { onMenu: () => void; notify: (text: string, error?: boolean) => void }) {
  const [todos, setTodos] = useState<Todo[] | null>(null);
  const [text, setText] = useState("");
  const [days, setDays] = useState("");
  const [editing, setEditing] = useState<{ id: string; value: string } | null>(null);
  const [now, setNow] = useState(Date.now());
  const textRef = useRef<HTMLInputElement>(null);

  const save = useCallback(
    (next: Todo[]) => {
      setTodos(next);
      api.writeText(TODO_FILE, JSON.stringify(next, null, 2)).catch((err) => notify(errText(err), true));
    },
    [notify],
  );

  useEffect(() => {
    loadTodos().then((list) => {
      const kept = dropExpired(list, Date.now());
      if (kept.length !== list.length) save(kept);
      else setTodos(list);
    });
  }, [save]);

  // Tick so countdowns update and expired tasks vanish while the page is open.
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 30000);
    return () => window.clearInterval(t);
  }, []);

  useEffect(() => {
    if (!todos) return;
    const kept = dropExpired(todos, now);
    if (kept.length !== todos.length) save(kept);
  }, [now, todos, save]);

  const add = () => {
    if (!todos || !text.trim()) return;
    const d = parseDays(days);
    if (!d.ok) return notify("Days must be a number above 0 (or leave it empty to keep it forever)", true);
    const created = Date.now();
    save([
      { id: `${created}-${Math.random().toString(36).slice(2, 8)}`, text: text.trim(), done: false, created, expires: d.ms === null ? null : created + d.ms },
      ...todos,
    ]);
    setText("");
    textRef.current?.focus();
  };

  const update = (id: string, patch: Partial<Todo>) => todos && save(todos.map((t) => (t.id === id ? { ...t, ...patch } : t)));

  const commitDays = () => {
    if (!editing) return;
    const d = parseDays(editing.value);
    if (!d.ok) return notify("Days must be a number above 0 (or empty for no limit)", true);
    // New length counts from now.
    update(editing.id, { expires: d.ms === null ? null : Date.now() + d.ms });
    setEditing(null);
  };

  const open = todos?.filter((t) => !t.done) ?? [];
  const finished = todos?.filter((t) => t.done) ?? [];

  const row = (t: Todo) => (
    <li key={t.id} className={`todo-row ${t.done ? "done" : ""}`}>
      <button
        className={`todo-check ${t.done ? "on" : ""}`}
        onClick={() => update(t.id, { done: !t.done })}
        aria-label={t.done ? "Mark as not done" : "Mark as done"}
      >
        {t.done && (
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M5 12l5 5L20 7" />
          </svg>
        )}
      </button>
      <span className="todo-text">{t.text}</span>
      {editing?.id === t.id ? (
        <span className="todo-days-edit">
          <input
            autoFocus
            inputMode="decimal"
            value={editing.value}
            placeholder="∞"
            onChange={(e) => setEditing({ id: t.id, value: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === "Enter") commitDays();
              if (e.key === "Escape") setEditing(null);
            }}
            onBlur={commitDays}
          />
          days
        </span>
      ) : (
        <button
          className="todo-left"
          title="Change how many days it stays (counted from now)"
          onClick={() => setEditing({ id: t.id, value: t.expires ? daysLabel(t.expires - Date.now()) : "" })}
        >
          {t.expires ? timeLeft(t.expires, now) : "no limit"}
        </button>
      )}
      <button className="icon-btn small todo-del" onClick={() => todos && save(todos.filter((x) => x.id !== t.id))} aria-label="Delete">
        <Icon name="close" size={14} />
      </button>
    </li>
  );

  return (
    <div className="todo-page">
      <header className="topbar">
        <div className="nav-btns">
          <button className="icon-btn mobile-only" onClick={onMenu} title="Folders">
            <Icon name="menu" />
          </button>
        </div>
        <h2 className="todo-title">
          <Icon name="check" size={20} /> To-do
        </h2>
      </header>

      <section className="content">
        <form
          className="todo-add"
          onSubmit={(e) => {
            e.preventDefault();
            add();
          }}
        >
          <input ref={textRef} className="todo-input" value={text} onChange={(e) => setText(e.target.value)} placeholder="What do you need to do?" />
          <label className="todo-days" title="How many days it stays. Any number, e.g. 3, 0.5, 45. Empty = forever.">
            <span>Stays for</span>
            <input inputMode="decimal" value={days} onChange={(e) => setDays(e.target.value)} placeholder="∞" />
            <span>days</span>
          </label>
          <button className="btn primary" type="submit" disabled={!text.trim()}>
            <Icon name="plus" size={15} /> Add
          </button>
        </form>

        {todos && todos.length === 0 && (
          <div className="empty">
            <Icon name="check" size={40} />
            <h3>Nothing to do</h3>
            <p>Add a task and type how many days it should stay. When the time runs out it removes itself.</p>
          </div>
        )}

        {open.length > 0 && <ul className="todo-list">{open.map(row)}</ul>}
        {finished.length > 0 && (
          <>
            <div className="todo-section">
              Done · {finished.length}
              <button className="link-btn" onClick={() => todos && save(todos.filter((t) => !t.done))}>
                Clear done
              </button>
            </div>
            <ul className="todo-list">{finished.map(row)}</ul>
          </>
        )}
      </section>
    </div>
  );
}
