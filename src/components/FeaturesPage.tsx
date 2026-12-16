import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api, type HotkeyAction } from "../api";
import { Icon } from "../icons";
import { IS_MOBILE } from "../platform";

interface Feature {
  title: string;
  body: ReactNode;
  /** Extra words people might search for. */
  keys?: string;
  desktopOnly?: boolean;
}
interface Section {
  id: string;
  title: string;
  icon: string;
  intro: string;
  items: Feature[];
}

const K = ({ children }: { children: ReactNode }) => <kbd className="kbd">{children}</kbd>;

const SLASH = [
  ["Text", "plain paragraph"],
  ["Title / Heading / Subheading", "three heading sizes"],
  ["Bullet list / Numbered list", "lists"],
  ["To-do list", "checkboxes you can tick"],
  ["Toggle section", "a block you can fold open and closed"],
  ["Quote", "quoted text"],
  ["Code", "a code block"],
  ["Divider", "a line between sections"],
  ["Table", "a 3 × 3 table (add rows and columns from the toolbar)"],
  ["Picture", "insert an image"],
  ["File", "put any file inside the note"],
  ["Drawing", "sketch with pen and highlighter"],
];

function sections(keys: Record<HotkeyAction, string>): Section[] {
  const hotkey = keys.open;
  return [
    {
      id: "start",
      title: "Getting started",
      icon: "vault",
      intro: "Vault keeps your notes, files, links, pictures and messages on this computer only.",
      items: [
        {
          title: "Everything is a real folder",
          body: (
            <>
              Every folder in Vault is a normal folder on your disk and every item is a normal file. You can also open the
              vault in File Explorer: right-click anything and choose <b>Show in File Explorer</b>.
            </>
          ),
          keys: "disk explorer location path",
        },
        {
          title: "Nothing leaves your device",
          body: "There is no cloud and no account. The phone gets updates from the PC over your own Wi-Fi.",
          keys: "privacy offline local cloud",
        },
        {
          title: "Change the vault folder",
          body: "Click Change vault under the vault name at the top of the sidebar to use a different folder.",
          keys: "switch move vault folder",
        },
      ],
    },
    {
      id: "save",
      title: "Saving things",
      icon: "plus",
      intro: "Use the New button, drag things in or just paste.",
      items: [
        {
          title: "The New button",
          body: "Note, Link, Message, Whiteboard, Add files, Add folders, or a new Folder. They are saved in the folder you are in.",
          keys: "create add new",
        },
        {
          title: "Drag and drop",
          body: "Drag files or folders from File Explorer onto the window to copy them into the folder you are in. Drop them onto an open note to put them inside the note instead.",
          keys: "import drop copy",
          desktopOnly: true,
        },
        {
          title: "Paste to save",
          body: (
            <>
              In a folder, press <K>Ctrl</K> + <K>V</K>. A web address is saved as a <b>link</b>, and any other text as a{" "}
              <b>message</b>. A message can store who sent it and from which app (WhatsApp, Telegram, …).
            </>
          ),
          keys: "paste clipboard link url message whatsapp telegram",
        },
        {
          title: "Whiteboards",
          body: "A large canvas for shapes, arrows, handwriting and text. The text you write on it is searchable too.",
          keys: "board canvas diagram excalidraw",
        },
      ],
    },
    {
      id: "notes",
      title: "Writing notes",
      icon: "note",
      intro: "Notes save themselves while you type.",
      items: [
        {
          title: "Slash commands",
          body: (
            <>
              Type <K>/</K> in a note to insert a block:
              <ul className="feat-list">
                {SLASH.map(([a, b]) => (
                  <li key={a}>
                    <b>{a}</b>: {b}
                  </li>
                ))}
              </ul>
            </>
          ),
          keys: "slash block insert heading list table checkbox code quote divider",
        },
        {
          title: "Formatting",
          body: "Select text and a small bar appears: bold, italic, highlight colours, text colour and links. The toolbar at the top also has fonts, sizes, alignment and lists.",
          keys: "bold italic underline color highlight font size align",
        },
        {
          title: "Draw and highlight on the note",
          body: (
            <>
              Click <b>Ink</b> in the toolbar to write, circle and highlight straight on top of your text with a pen, a
              highlighter or an eraser. Pick a colour and thickness; click Ink again to go back to typing. Your marks stay
              attached to the paragraph you drew on, so they move with it when you add text above.
            </>
          ),
          keys: "ink draw pen highlighter marker annotate handwriting circle",
        },
        {
          title: "Pictures and drawings",
          body: "Insert a picture with the picture button or /Picture. The Draw button makes a separate sketch picture; double-click a sketch to edit it again.",
          keys: "image photo sketch pen draw",
        },
        {
          title: "Files inside a note",
          body: (
            <>
              Drop files onto a note, or use the paperclip button, to put them inside it as cards. Click a card to open the
              file. <K>Ctrl</K> + click shows it in File Explorer.
            </>
          ),
          keys: "attach attachment pdf video document paperclip",
        },
        {
          title: "Copy the whole note",
          body: (
            <>
              The <b>Copy</b> button at the end of the toolbar has two choices. <b>Text only</b> copies just the words.{" "}
              <b>Everything</b> also copies the formatting, pictures, videos and files, so pasting into File Explorer,
              WhatsApp, email or Word gives you all of it.
            </>
          ),
          keys: "copy clipboard share export",
          desktopOnly: true,
        },
        {
          title: "Note history",
          body: "The clock button at the top of a note shows earlier versions. Preview any of them and restore it. Vault keeps one version each time you come back to edit (at most one every 10 minutes), and restoring keeps the current text too, so you can switch back.",
          keys: "history version undo restore previous old",
        },
        {
          title: "Reminders",
          body: "The bell button at the top of a note sets a reminder: in an hour, this evening, tomorrow, next week, or any date. At that time Windows shows a notification, and Vault offers to open the note. See and delete all your reminders on the Reminders page in the sidebar.",
          keys: "reminder alarm notification bell remind",
          desktopOnly: true,
        },
        {
          title: "The Reminders page",
          body: "All reminders in one list, grouped into Today, Tomorrow, Next 7 days and Later. Search them, snooze one by an hour or a day, or tick several and delete them together. Keys: ↑ ↓ to move, Enter to open, Space to select, Delete to remove.",
          keys: "reminders list snooze delete bulk",
          desktopOnly: true,
        },
      ],
    },
    {
      id: "organize",
      title: "Organizing",
      icon: "folder",
      intro: "Folders on the left, everything of one type under Library.",
      items: [
        {
          title: "Move things",
          body: "Drag any item onto a folder in the sidebar, or onto a folder name in the path at the top. You can also right-click and choose Move to…",
          keys: "drag move folder",
        },
        {
          title: "Right-click menu",
          body: "Right-click any item or folder to open, rename, move, change a folder's place in the list (Move up / Move down), show in File Explorer, open with its default app, lock or delete.",
          keys: "context menu rename delete order",
        },
        {
          title: "Folder logos",
          body: "Right-click a folder → Folder logo… to give it an emoji or your own picture (a company logo, a photo…). It shows in the sidebar and on the folder card.",
          keys: "logo icon emoji folder picture custom",
        },
        {
          title: "Library",
          body: "Notes, Links, Photos, Videos, Messages, Whiteboards and Files: everything of one type from all folders, in one place.",
          keys: "library type photos videos links",
        },
        {
          title: "To-do",
          body: "A quick list of things to do. Give a task a number of days and it disappears by itself after that, or leave the days empty to keep it.",
          keys: "todo task checklist expire days",
        },
      ],
    },
    {
      id: "search",
      title: "Finding things",
      icon: "search",
      intro: "One search box finds names, note text, and text inside files and pictures.",
      items: [
        {
          title: "Search",
          body: (
            <>
              Press <K>Ctrl</K> + <K>K</K> and type. Choose <b>Everywhere</b> or <b>This folder</b> above the results.
            </>
          ),
          keys: "find search",
        },
        {
          title: "Search by type",
          body: (
            <>
              Add <code>type:photo</code>, <code>type:link</code>, <code>type:note</code>, <code>type:video</code>,{" "}
              <code>type:message</code>, <code>type:board</code> or <code>type:file</code> to the search. For example:{" "}
              <code>invoice type:file</code>.
            </>
          ),
          keys: "filter type",
        },
        {
          title: "Inside PDFs, Office files and pictures",
          body: "Vault reads the text inside PDFs, Word, PowerPoint and Excel files, and the words in pictures and screenshots, so searching finds them too. New files are read in the background. While that is happening, the results say how many are still being read.",
          keys: "ocr pdf word excel powerpoint screenshot image text inside",
          desktopOnly: true,
        },
      ],
    },
    {
      id: "safety",
      title: "Keeping things safe",
      icon: "lock",
      intro: "Several layers protect you from mistakes.",
      items: [
        {
          title: "Lock",
          body: "Right-click → Lock. A locked item or folder can't be deleted until you unlock it. Locking a folder protects everything inside it.",
          keys: "lock protect",
        },
        {
          title: "Trash",
          body: "Deleted things go to the vault trash first (the .vault/trash folder), so you can get them back from there. The Trash button at the bottom of the sidebar empties it.",
          keys: "trash delete restore recycle",
        },
        {
          title: "Daily backups",
          body: "Once a day (only if something changed) Vault copies everything into the Vault Backup folder, one folder per backup, named by date. The Backup button at the bottom of the sidebar opens that folder so you can look inside or delete old backups. Deleting one never affects the others.",
          keys: "backup copy restore safety",
          desktopOnly: true,
        },
      ],
    },
    {
      id: "look",
      title: "Make it yours",
      icon: "palette",
      intro: "Change how the app and your notes look. Saved on this device.",
      items: [
        {
          title: "Themes",
          body: "Theme (bottom of the sidebar) has Dark, Midnight, Forest, Rose, Mocha, Light and Paper. Changes show straight away.",
          keys: "theme dark light color colour appearance",
        },
        {
          title: "Accent colour and fonts",
          body: "Pick the colour for buttons and folders (or any colour you like), the app font, and a bigger or smaller size for everything.",
          keys: "accent font size zoom bigger",
        },
        {
          title: "Note look",
          body: "Choose the note font, text size, line spacing, page width, and the page colour: the theme's, white paper, sepia or dark.",
          keys: "note font paper sepia white width spacing",
        },
      ],
    },
    {
      id: "background",
      title: "Always ready",
      icon: "keyboard",
      intro: "Vault stays ready in the background.",
      items: [
        {
          title: "Open Vault from anywhere",
          body: (
            <>
              Press <K>{hotkey || "your shortcut"}</K> in any app to bring Vault to the front. Change it with the keyboard
              button at the bottom of the sidebar.
            </>
          ),
          keys: "hotkey shortcut global open",
          desktopOnly: true,
        },
        {
          title: "Draw on the screen",
          body: (
            <>
              Press <K>{keys.draw || "your draw shortcut"}</K> to draw and highlight over anything on screen. Press it again
              (or Esc) to wipe the marks and close.
            </>
          ),
          keys: "draw screen overlay highlight annotate pen",
          desktopOnly: true,
        },
        {
          title: "Snip, zoom and draw",
          body: (
            <>
              Press <K>{keys.snip || "your snip shortcut"}</K>, drag over part of the screen and it fills the screen so you
              can draw on it. Closing saves it as a picture in the “Snips” folder, ready to move anywhere.
            </>
          ),
          keys: "snip screenshot capture zoom draw save picture",
          desktopOnly: true,
        },
        {
          title: "Select many at once",
          body: "Ctrl+click or Shift+click items (or tick their circle) to pick several, Ctrl+A for all (on the phone: long-press, then Select). Then move or delete them together, or drag them onto a folder.",
          keys: "select multiple many all bulk delete move",
        },
        {
          title: "Tray and start-up",
          body: "Closing the window keeps Vault running in the tray (near the clock), and it starts by itself when Windows starts. That way the shortcut and reminders always work. Right-click the tray icon to quit. You can switch this off in the shortcut window.",
          keys: "tray background startup windows quit close",
          desktopOnly: true,
        },
        {
          title: "Updates and the phone app",
          body: "The Update button at the bottom of the sidebar installs new versions. It can also send the phone app to your Android phone over the same Wi-Fi.",
          keys: "update phone android install",
          desktopOnly: true,
        },
      ],
    },
  ];
}

function shortcuts(keys: Record<HotkeyAction, string>): [ReactNode, string][] {
  const hotkey = keys.open;
  const desktop: [ReactNode, string][] = [
    [<K key="h">{hotkey || "Ctrl+Alt+V"}</K>, "Open Vault from any app"],
    [<><K>Ctrl</K> + <K>K</K></>, "Search"],
    [<><K>Ctrl</K> + <K>N</K></>, "New note"],
    [<><K>Ctrl</K> + <K>V</K></>, "In a folder: save a pasted link or message"],
    [<><K>Alt</K> + <K>←</K> / <K>→</K></>, "Back / forward (the mouse side buttons work too)"],
    [<K key="b">Backspace</K>, "Up to the parent folder"],
    [<K key="e">Esc</K>, "Close a menu, a window or the search"],
    [<><K>←</K> / <K>→</K></>, "In a preview: previous / next item"],
    [<K key="s">/</K>, "In a note: insert a block"],
    [<><K>Ctrl</K> + <K>B</K> / <K>I</K> / <K>U</K></>, "In a note: bold / italic / underline"],
    [<><K>Ctrl</K> + <K>Z</K> / <K>Y</K></>, "In a note: undo / redo"],
    [<><K>Ctrl</K> + click</>, "On a file in a note: show it in File Explorer · on a link: open it"],
    [<K key="d">Double-click</K>, "On a sketch picture: edit it"],
    [<K key="dr">{keys.draw || "Draw shortcut"}</K>, "Draw on the screen · again to wipe and close"],
    [<K key="sn">{keys.snip || "Snip shortcut"}</K>, "Snip part of the screen, zoom and draw · saves to Snips"],
    [<><K>Ctrl</K> / <K>Shift</K> + click</>, "Select several items · Ctrl+A selects all"],
  ];
  return IS_MOBILE ? desktop.slice(8, 9) : desktop;
}

const textOf = (n: ReactNode): string => {
  if (n === null || n === undefined || typeof n === "boolean") return "";
  if (typeof n === "string" || typeof n === "number") return String(n);
  if (Array.isArray(n)) return n.map(textOf).join(" ");
  if (typeof n === "object" && "props" in n) return textOf((n as { props: { children?: ReactNode } }).props.children);
  return "";
};

/** A guide to what Vault can do, with every shortcut. */
export function FeaturesPage({ onMenu }: { onMenu: () => void }) {
  const [hotkeys, setHotkeys] = useState<Record<HotkeyAction, string>>({ open: "", draw: "", snip: "" });
  const [q, setQ] = useState("");
  useEffect(() => {
    if (!IS_MOBILE) api.getHotkeys().then(setHotkeys).catch(() => {});
  }, []);

  const all = useMemo(() => sections(hotkeys), [hotkeys]);
  const needle = q.trim().toLowerCase();
  const shown = all
    .map((s) => ({
      ...s,
      items: s.items.filter(
        (f) =>
          !(IS_MOBILE && f.desktopOnly) &&
          (!needle || `${f.title} ${textOf(f.body)} ${f.keys ?? ""} ${s.title}`.toLowerCase().includes(needle)),
      ),
    }))
    .filter((s) => s.items.length);
  const keys = shortcuts(hotkeys).filter(([k, d]) => !needle || `${textOf(k)} ${d} shortcut keyboard`.toLowerCase().includes(needle));

  const scroller = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState("start");
  // Highlight the section you're reading in the side list.
  useEffect(() => {
    const root = scroller.current;
    if (!root) return;
    const onScroll = () => {
      const secs = [...root.querySelectorAll<HTMLElement>(".feat-section")];
      const top = root.getBoundingClientRect().top + 90;
      let cur = secs[0]?.id;
      for (const el of secs) if (el.getBoundingClientRect().top <= top) cur = el.id;
      if (root.scrollTop + root.clientHeight >= root.scrollHeight - 4) cur = secs[secs.length - 1]?.id;
      if (cur) setActive(cur.replace("feat-", ""));
    };
    onScroll();
    root.addEventListener("scroll", onScroll);
    return () => root.removeEventListener("scroll", onScroll);
  }, [needle]);
  const jump = (id: string) => document.getElementById(`feat-${id}`)?.scrollIntoView({ behavior: "smooth", block: "start" });

  return (
    <div className="todo-page feat-page">
      <header className="topbar">
        <div className="nav-btns">
          <button className="icon-btn mobile-only" onClick={onMenu} title="Folders">
            <Icon name="menu" />
          </button>
        </div>
        <h2 className="todo-title">
          <Icon name="star" size={20} /> Features
        </h2>
        <div className="rem-search">
          <Icon name="search" size={15} />
          <input placeholder="Find a feature…" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Escape" && setQ("")} />
        </div>
      </header>

      <div className="feat-layout">
        <nav className="feat-side">
          {shown.map((s) => (
            <button key={s.id} className={active === s.id ? "on" : ""} onClick={() => jump(s.id)}>
              <Icon name={s.icon} size={15} /> {s.title}
              <span>{s.items.length}</span>
            </button>
          ))}
          {keys.length > 0 && (
            <button className={active === "keys" ? "on" : ""} onClick={() => jump("keys")}>
              <Icon name="keyboard" size={15} /> Shortcuts
              <span>{keys.length}</span>
            </button>
          )}
        </nav>

        <div className="feat-main" ref={scroller}>
          {shown.map((s) => (
            <section key={s.id} id={`feat-${s.id}`} className="feat-section">
              <div className="feat-head">
                <span className="feat-icon">
                  <Icon name={s.icon} size={18} />
                </span>
                <div>
                  <h3>{s.title}</h3>
                  <p>{s.intro}</p>
                </div>
              </div>
              <div className="feat-panel">
                {s.items.map((f) => (
                  <div key={f.title} className="feat-row">
                    <h4>{f.title}</h4>
                    <div className="feat-body">{f.body}</div>
                  </div>
                ))}
              </div>
            </section>
          ))}

          {keys.length > 0 && (
            <section id="feat-keys" className="feat-section">
              <div className="feat-head">
                <span className="feat-icon">
                  <Icon name="keyboard" size={18} />
                </span>
                <div>
                  <h3>Keyboard shortcuts</h3>
                  <p>Work faster without the mouse.</p>
                </div>
              </div>
              <div className="feat-panel">
                {keys.map(([k, d], i) => (
                  <div key={i} className="feat-row feat-key">
                    <h4>{k}</h4>
                    <div className="feat-body">{d}</div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {!shown.length && !keys.length && <p className="feat-empty">Nothing matches “{q}”.</p>}
        </div>
      </div>
    </div>
  );
}
