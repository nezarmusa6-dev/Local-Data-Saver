import { useFolderLogo } from "../folderIcons";
import type { Kind } from "../api";
import { Icon } from "../icons";

export const KIND_COLOR: Record<Kind, string> = {
  folder: "#7c8cff",
  note: "#f2c94c",
  message: "#4fd1a1",
  link: "#5aa9ff",
  photo: "#f78fb3",
  video: "#b18cff",
  audio: "#ff9f5a",
  doc: "#9aa4b6",
  board: "#ffc857",
  notebook: "#ff9f5a",
};

/** Filled square badge with the type's glyph: the small icon used everywhere for a kind. */
export function KindBadge({ kind, size = 26 }: { kind: Kind; size?: number }) {
  if (kind === "folder") return <FolderGlyph size={size} />;
  const color = KIND_COLOR[kind];
  return (
    <span
      className="kind-badge"
      style={{
        width: size,
        height: size,
        borderRadius: Math.round(size * 0.3),
        color,
        background: `color-mix(in srgb, ${color} 18%, transparent)`,
        boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${color} 30%, transparent)`,
      }}
    >
      <Icon name={kind} size={Math.round(size * 0.58)} />
    </span>
  );
}

/** Two-tone filled folder, clearly different from any file icon. */
/** A folder picture, or the folder's own logo (emoji or picture) when `path` has one. */
export function FolderGlyph({ size = 20, open = false, path }: { size?: number; open?: boolean; path?: string }) {
  const logo = useFolderLogo(path);
  if (logo && "emoji" in logo)
    return (
      <span className="folder-logo emoji" style={{ width: size, height: size, fontSize: size * 0.86 }} aria-hidden="true">
        {logo.emoji}
      </span>
    );
  if (logo && "src" in logo)
    return <img className="folder-logo pic" src={logo.src} width={size} height={size} alt="" draggable={false} />;
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" className="folder-glyph">
      <path d="M2.5 6.5A2 2 0 0 1 4.5 4.5h4.6l2 2h8.4a2 2 0 0 1 2 2v1H2.5z" fill="var(--folder-back)" />
      {open ? (
        <path d="M3.8 9.5h17.9a1 1 0 0 1 1 1.2l-1.5 7.6a2 2 0 0 1-2 1.7H4.6a2 2 0 0 1-2-1.7L1.8 10.7a1 1 0 0 1 1-1.2z" fill="var(--folder-front)" />
      ) : (
        <rect x="2.5" y="8.5" width="19" height="11" rx="2" fill="var(--folder-front)" />
      )}
    </svg>
  );
}

const EXT_GROUPS: [string[], string, string][] = [
  [["pdf"], "#e5484d", "PDF"],
  [["doc", "docx", "odt", "rtf", "pages"], "#3b82f6", "DOC"],
  [["xls", "xlsx", "csv", "ods", "numbers"], "#22a06b", "XLS"],
  [["ppt", "pptx", "odp", "key"], "#f97316", "PPT"],
  [["zip", "rar", "7z", "tar", "gz", "bz2"], "#d4a017", "ZIP"],
  [
    ["js", "ts", "tsx", "jsx", "py", "rs", "html", "css", "json", "xml", "yml", "yaml", "sh", "c", "cpp", "h", "java", "go", "sql", "cs"],
    "#a855f7",
    "",
  ],
  [["txt", "md", "log", "ini"], "#94a3b8", "TXT"],
  [["exe", "msi", "apk", "dmg", "bat"], "#64748b", "APP"],
  [["epub", "mobi"], "#14b8a6", "BOOK"],
  [["ttf", "otf", "woff", "woff2"], "#ec4899", "FONT"],
];

export function extStyle(suffix: string): { color: string; label: string } {
  const ext = suffix.replace(/^\./, "").toLowerCase();
  for (const [exts, color, label] of EXT_GROUPS) {
    if (exts.includes(ext)) return { color, label: label || ext.toUpperCase() };
  }
  return { color: "#8a92a3", label: ext.toUpperCase().slice(0, 4) || "FILE" };
}

/** Document with folded corner and a coloured label showing the file type. */
export function FileGlyph({ suffix, size = 56 }: { suffix: string; size?: number }) {
  const { color, label } = extStyle(suffix);
  return (
    <svg width={size * 0.82} height={size} viewBox="0 0 41 50" aria-hidden="true">
      <path d="M4 1h23l13 13v32a3 3 0 0 1-3 3H4a3 3 0 0 1-3-3V4a3 3 0 0 1 3-3z" fill="#262b36" stroke="#3a4150" />
      <path d="M27 1v10a3 3 0 0 0 3 3h10" fill="#323846" stroke="#3a4150" />
      <path d="M8 21h20M8 26h24M8 31h16" stroke="#3d4454" strokeWidth="2" strokeLinecap="round" />
      <rect x="-1" y="35" width={label.length > 3 ? 32 : 27} height="11" rx="3" fill={color} />
      <text
        x={label.length > 3 ? 15 : 12.5}
        y="43.2"
        textAnchor="middle"
        fontSize="7.4"
        fontWeight="700"
        fill="#fff"
        fontFamily="Segoe UI, sans-serif"
      >
        {label}
      </text>
    </svg>
  );
}
