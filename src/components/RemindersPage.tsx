import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, errText, parentOf, type Reminder } from "../api";
import { Icon } from "../icons";

type Group = "overdue" | "today" | "tomorrow" | "week" | "later";
const GROUPS: { key: Group; label: string }[] = [
  { key: "overdue", label: "Overdue" },
  { key: "today", label: "Today" },
  { key: "tomorrow", label: "Tomorrow" },
  { key: "week", label: "Next 7 days" },
  { key: "later", label: "Later" },
];

const dayStart = (ms: number) => {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};

function groupOf(at: number, now: number): Group {
  if (at <= now) return "overdue";
  const today = dayStart(now);
  const day = 24 * 3600e3;
  if (at < today + day) return "today";
  if (at < today + 2 * day) return "tomorrow";
  if (at < today + 8 * day) return "week";
  return "later";
}

const time = (ms: number) => new Date(ms).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
const date = (ms: number) => new Date(ms).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });

function relative(ms: number, now: number): string {
  const min = Math.round((ms - now) / 60000);
  if (min <= 0) return min > -60 ? `${-min} min ago` : `${Math.round(-min / 60)} h ago`;
  if (min < 60) return `in ${min} min`;
  const h = Math.round(min / 60);
  if (h < 48) return `in ${h} h`;
  return `in ${Math.round(h / 24)} days`;
}

/** Every reminder in the vault, grouped by when they're due. Open, snooze or delete them (one or many). */
export function RemindersPage({
  onMenu,
  onOpen,
  notify,
}: {
  onMenu: () => void;
  onOpen: (path: string) => void;
  notify: (msg: string, error?: boolean) => void;
}) {
  const [list, setList] = useState<Reminder[] | null>(null);
  const [now, setNow] = useState(Date.now());
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<Group | "all">("all");
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [focus, setFocus] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);

  const load = useCallback(() => {
    api
      .listReminders()
      .then((l) => {
        setList(l);
        setSelected((s) => new Set([...s].filter((id) => l.some((r) => r.id === id))));
      })
      .catch((err) => notify(errText(err), true));
  }, [notify]);

  useEffect(() => {
    load();
    const t = window.setInterval(() => {
      setNow(Date.now());
      load();
    }, 30000);
    return () => window.clearInterval(t);
  }, [load]);

  const needle = q.trim().toLowerCase();
  const visible = useMemo(
    () =>
      (list ?? []).filter(
        (r) =>
          (filter === "all" || groupOf(r.at, now) === filter) &&
          (!needle || `${r.title} ${r.message} ${r.path}`.toLowerCase().includes(needle)),
      ),
    [list, filter, needle, now],
  );
  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const r of list ?? []) c[groupOf(r.at, now)] = (c[groupOf(r.at, now)] ?? 0) + 1;
    return c;
  }, [list, now]);

  const remove = async (ids: number[]) => {
    try {
      for (const id of ids) await api.deleteReminder(id);
      notify(ids.length === 1 ? "Reminder deleted" : `${ids.length} reminders deleted`);
      setSelected(new Set());
      load();
    } catch (err) {
      notify(errText(err), true);
    }
  };

  const snooze = async (r: Reminder, ms: number, label: string) => {
    try {
      await api.addReminder(r.path, Math.max(Date.now(), r.at) + ms, r.message);
      await api.deleteReminder(r.id);
      notify(`Moved ${label}`);
      load();
    } catch (err) {
      notify(errText(err), true);
    }
  };

  const toggle = (id: number) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  // Keyboard: ↑/↓ move, Enter opens, Space selects, Delete removes.
  const onKey = (e: React.KeyboardEvent) => {
    if ((e.target as HTMLElement).tagName === "INPUT" && (e.target as HTMLInputElement).type !== "checkbox") return;
    const r = visible[focus];
    if (e.key === "ArrowDown") setFocus((f) => Math.min(visible.length - 1, f + 1));
    else if (e.key === "ArrowUp") setFocus((f) => Math.max(0, f - 1));
    else if (e.key === "Enter" && r) onOpen(r.path);
    else if (e.key === " " && r) toggle(r.id);
    else if (e.key === "Delete" && r) void remove(selected.size ? [...selected] : [r.id]);
    else return;
    e.preventDefault();
  };
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-i="${focus}"]`)?.scrollIntoView({ block: "nearest" });
  }, [focus]);
  useEffect(() => setFocus((f) => Math.min(f, Math.max(0, visible.length - 1))), [visible.length]);

  const allSelected = visible.length > 0 && visible.every((r) => selected.has(r.id));
  let index = -1;

  return (
    <div className="todo-page rem-page">
      <header className="topbar">
        <div className="nav-btns">
          <button className="icon-btn mobile-only" onClick={onMenu} title="Folders">
            <Icon name="menu" />
          </button>
        </div>
        <h2 className="todo-title">
          <Icon name="bell" size={20} /> Reminders
        </h2>
        <div className="rem-search">
          <Icon name="search" size={15} />
          <input placeholder="Search reminders…" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Escape" && setQ("")} />
        </div>
      </header>

      <div className="content" tabIndex={0} onKeyDown={onKey} ref={listRef}>
        {list === null ? (
          <p className="feat-intro">Loading…</p>
        ) : list.length === 0 ? (
          <div className="empty-reminders">
            <Icon name="bell" size={34} />
            <p>No reminders set.</p>
            <p className="feat-intro">Open a note and click the bell at the top right to add one.</p>
          </div>
        ) : (
          <>
            <div className="rem-chips">
              <button className={filter === "all" ? "on" : ""} onClick={() => setFilter("all")}>
                All <b>{list.length}</b>
              </button>
              {GROUPS.filter((g) => counts[g.key]).map((g) => (
                <button key={g.key} className={`${filter === g.key ? "on" : ""} ${g.key === "overdue" ? "rem-warn" : ""}`} onClick={() => setFilter(g.key)}>
                  {g.label} <b>{counts[g.key]}</b>
                </button>
              ))}
            </div>

            <div className={`rem-bar ${selected.size ? "active" : ""}`}>
              <label className="rem-check">
                <input
                  type="checkbox"
                  checked={allSelected}
                  onChange={() => setSelected(allSelected ? new Set() : new Set(visible.map((r) => r.id)))}
                />
                {selected.size ? `${selected.size} selected` : "Select all"}
              </label>
              {selected.size > 0 && (
                <>
                  <button className="btn ghost" onClick={() => setSelected(new Set())}>
                    Clear
                  </button>
                  <button className="btn danger-btn" onClick={() => void remove([...selected])}>
                    <Icon name="trash" size={14} /> Delete {selected.size}
                  </button>
                </>
              )}
              <span className="rem-hint muted small">↑ ↓ move · Enter open · Space select · Del delete</span>
            </div>

            {visible.length === 0 && <p className="feat-intro">Nothing matches.</p>}

            {GROUPS.map((g) => {
              const rows = visible.filter((r) => groupOf(r.at, now) === g.key);
              if (!rows.length) return null;
              return (
                <section key={g.key} className="rem-group">
                  <h3 className={g.key === "overdue" ? "rem-warn" : ""}>{g.label}</h3>
                  {rows.map((r) => {
                    index += 1;
                    const i = index;
                    return (
                      <div
                        key={r.id}
                        data-i={i}
                        className={`rem-row ${selected.has(r.id) ? "selected" : ""} ${focus === i ? "focused" : ""}`}
                        onClick={() => setFocus(i)}
                        onDoubleClick={() => onOpen(r.path)}
                      >
                        <input type="checkbox" checked={selected.has(r.id)} onChange={() => toggle(r.id)} aria-label="Select" />
                        <div className="rem-time">
                          <b>{time(r.at)}</b>
                          <span>{date(r.at)}</span>
                        </div>
                        <div className="rem-what">
                          <button className="rem-title" onClick={() => onOpen(r.path)} title="Open the note">
                            {r.title}
                          </button>
                          <span className="rem-sub">
                            {r.message && <span className="rem-msg">{r.message}</span>}
                            <span className="muted">
                              <Icon name="folder" size={11} /> {parentOf(r.path) || "Top level"}
                            </span>
                          </span>
                        </div>
                        <span className={`rem-rel ${g.key === "overdue" ? "rem-warn" : ""}`}>{relative(r.at, now)}</span>
                        <div className="rem-actions">
                          <button className="icon-btn" title="Snooze 1 hour" onClick={() => void snooze(r, 3600e3, "1 hour later")}>
                            +1h
                          </button>
                          <button className="icon-btn" title="Snooze 1 day" onClick={() => void snooze(r, 24 * 3600e3, "to tomorrow")}>
                            +1d
                          </button>
                          <button className="icon-btn" title="Open the note" onClick={() => onOpen(r.path)}>
                            <Icon name="external" size={15} />
                          </button>
                          <button className="icon-btn danger-text" title="Delete" onClick={() => void remove([r.id])}>
                            <Icon name="trash" size={15} />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </section>
              );
            })}
          </>
        )}
      </div>
    </div>
  );
}
