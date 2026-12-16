import { getCurrentWebview } from "@tauri-apps/api/webview";

/** Look of the whole app and of notes. Saved on this device (localStorage). */
export interface ThemeSettings {
  preset: string;
  /** Custom accent colour, or null for the theme's own. */
  accent: string | null;
  uiFont: string;
  /** Whole-app zoom, 0.85–1.3. */
  zoom: number;
  noteFont: string;
  noteSize: number;
  noteLine: number;
  noteWidth: "narrow" | "normal" | "wide" | "full";
  /** Background of note pages: the theme's, or a paper style. */
  paper: "theme" | "white" | "sepia" | "dark";
}

type Vars = Record<string, string>;
export interface Preset {
  id: string;
  name: string;
  light: boolean;
  vars: Vars;
}

const dark = (bg: string, panel: string, panel2: string, hover: string, border: string, accent: string, accent2: string, extra: Vars = {}): Vars => ({
  "--bg": bg,
  "--panel": panel,
  "--panel-2": panel2,
  "--hover": hover,
  "--border": border,
  "--accent": accent,
  "--accent-2": accent2,
  ...extra,
});

export const PRESETS: Preset[] = [
  { id: "dark", name: "Dark", light: false, vars: {} },
  {
    id: "midnight",
    name: "Midnight",
    light: false,
    vars: dark("#070a12", "#0c111d", "#121a2a", "#18223a", "#1c2740", "#5aa9ff", "#3d8ef0", { "--border-strong": "#2a3958", "--code-bg": "#05070d" }),
  },
  {
    id: "forest",
    name: "Forest",
    light: false,
    vars: dark("#0b110e", "#101814", "#16211b", "#1d2b23", "#22322a", "#4fd1a1", "#2fb886", { "--border-strong": "#33483c", "--code-bg": "#070c09" }),
  },
  {
    id: "rose",
    name: "Rose",
    light: false,
    vars: dark("#120c10", "#1a1117", "#22171f", "#2c1d28", "#33222e", "#f78fb3", "#e66b98", { "--border-strong": "#4a3243", "--code-bg": "#0c070a" }),
  },
  {
    id: "mocha",
    name: "Mocha",
    light: false,
    vars: dark("#14110f", "#1c1815", "#24201c", "#2e2823", "#352e28", "#e0a96d", "#c98d4f", { "--border-strong": "#4b4138", "--code-bg": "#0e0c0a" }),
  },
  {
    id: "light",
    name: "Light",
    light: true,
    vars: {
      "--bg": "#f6f7f9",
      "--panel": "#ffffff",
      "--panel-2": "#f0f2f5",
      "--hover": "#e8ebf0",
      "--border": "#dfe3ea",
      "--border-strong": "#c5ccd8",
      "--text": "#1d2129",
      "--text-2": "#3b4252",
      "--muted": "#6b7385",
      "--link-text": "#2f5fd0",
      "--accent": "#5d6ef0",
      "--accent-2": "#4757d6",
      "--code-bg": "#eef0f4",
      "--tint-1": "rgba(0, 0, 0, 0.02)",
      "--tint-2": "rgba(0, 0, 0, 0.05)",
      "--tint-3": "rgba(0, 0, 0, 0.1)",
      "--placeholder": "#b3bac7",
    },
  },
  {
    id: "paper",
    name: "Paper",
    light: true,
    vars: {
      "--bg": "#f5f0e6",
      "--panel": "#fbf8f1",
      "--panel-2": "#efe8da",
      "--hover": "#e8dfcd",
      "--border": "#e0d6c2",
      "--border-strong": "#cbbd9f",
      "--text": "#2b2620",
      "--text-2": "#4a4238",
      "--muted": "#857a69",
      "--link-text": "#9a5b13",
      "--accent": "#c07a2c",
      "--accent-2": "#a5651d",
      "--code-bg": "#ece4d4",
      "--tint-1": "rgba(60, 40, 0, 0.03)",
      "--tint-2": "rgba(60, 40, 0, 0.06)",
      "--tint-3": "rgba(60, 40, 0, 0.12)",
      "--placeholder": "#c2b59c",
    },
  },
];

export const UI_FONTS = [
  { label: "Segoe UI (default)", value: "" },
  { label: "Rounded", value: '"Segoe UI Variable Display", "Segoe UI", sans-serif' },
  { label: "Arial", value: "Arial, sans-serif" },
  { label: "Verdana (wide)", value: "Verdana, sans-serif" },
  { label: "Tahoma", value: "Tahoma, sans-serif" },
  { label: "Georgia (serif)", value: "Georgia, serif" },
  { label: "Cascadia (mono)", value: '"Cascadia Code", Consolas, monospace' },
];
export const NOTE_FONTS = [
  { label: "Same as app", value: "" },
  { label: "Georgia (serif)", value: "Georgia, serif" },
  { label: "Times (classic)", value: '"Times New Roman", serif' },
  { label: "Arial", value: "Arial, sans-serif" },
  { label: "Verdana", value: "Verdana, sans-serif" },
  { label: "Handwriting", value: '"Segoe Print", "Ink Free", cursive' },
  { label: "Cascadia (mono)", value: '"Cascadia Code", Consolas, monospace' },
];
export const ACCENTS = ["#7c8cff", "#5aa9ff", "#4fd1a1", "#f2c94c", "#ff9f5a", "#f06272", "#f78fb3", "#b18cff", "#2dd4bf", "#a3e635"];
const WIDTHS = { narrow: "680px", normal: "860px", wide: "1100px", full: "100%" };

export const DEFAULT_THEME: ThemeSettings = {
  preset: "dark",
  accent: null,
  uiFont: "",
  zoom: 1,
  noteFont: "",
  noteSize: 15.5,
  noteLine: 1.7,
  noteWidth: "normal",
  paper: "theme",
};

const KEY = "vault.theme";

export function loadTheme(): ThemeSettings {
  try {
    return { ...DEFAULT_THEME, ...JSON.parse(localStorage.getItem(KEY) || "{}") };
  } catch {
    return DEFAULT_THEME;
  }
}

export function saveTheme(t: ThemeSettings) {
  localStorage.setItem(KEY, JSON.stringify(t));
  applyTheme(t);
}

/** "#rrggbb" darker by `f` (0–1). */
function shade(hex: string, f: number): string {
  const n = parseInt(hex.slice(1), 16);
  const c = (v: number) => Math.max(0, Math.min(255, Math.round(v * (1 - f))));
  return `#${[(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => c(v).toString(16).padStart(2, "0")).join("")}`;
}
function lighten(hex: string, f: number): string {
  const n = parseInt(hex.slice(1), 16);
  const c = (v: number) => Math.round(v + (255 - v) * f);
  return `#${[(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => c(v).toString(16).padStart(2, "0")).join("")}`;
}

let applied: string[] = [];

export function applyTheme(t: ThemeSettings) {
  const root = document.documentElement;
  const preset = PRESETS.find((p) => p.id === t.preset) ?? PRESETS[0];
  for (const k of applied) root.style.removeProperty(k);
  const vars: Vars = { ...preset.vars };
  const accent = t.accent ?? vars["--accent"];
  if (t.accent) {
    vars["--accent"] = t.accent;
    vars["--accent-2"] = shade(t.accent, 0.15);
  }
  if (accent) {
    vars["--folder-back"] = shade(accent, 0.22);
    vars["--folder-front"] = lighten(accent, 0.15);
    vars["--k-folder"] = accent;
  }
  if (t.uiFont) vars["font-family"] = t.uiFont;
  if (t.noteFont) vars["--note-font"] = t.noteFont;
  vars["--note-size"] = `${t.noteSize}px`;
  vars["--note-line"] = String(t.noteLine);
  vars["--note-width"] = WIDTHS[t.noteWidth] ?? WIDTHS.normal;
  for (const [k, v] of Object.entries(vars)) root.style.setProperty(k, v);
  applied = Object.keys(vars);
  root.style.colorScheme = preset.light ? "light" : "dark";
  root.classList.toggle("theme-light", preset.light);
  root.classList.remove("paper-white", "paper-sepia", "paper-dark");
  if (t.paper !== "theme") root.classList.add(`paper-${t.paper}`);
  getCurrentWebview()
    .setZoom(t.zoom)
    .catch(() => {});
}
