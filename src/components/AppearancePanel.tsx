import { useState } from "react";
import { ACCENTS, DEFAULT_THEME, NOTE_FONTS, PRESETS, UI_FONTS, loadTheme, saveTheme, type ThemeSettings } from "../theme";
import { Modal } from "./Modals";

function Segmented<T extends string | number>({ value, options, onChange }: { value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div className="segmented">
      {options.map(([v, label]) => (
        <button key={String(v)} className={v === value ? "on" : ""} onClick={() => onChange(v)}>
          {label}
        </button>
      ))}
    </div>
  );
}

/** Theme, colours, fonts and note look. Every change shows at once and is saved on this device. */
export function AppearancePanel({ onClose }: { onClose: () => void }) {
  const [t, setT] = useState<ThemeSettings>(loadTheme);
  const set = (patch: Partial<ThemeSettings>) => {
    const next = { ...t, ...patch };
    setT(next);
    saveTheme(next);
  };

  return (
    <Modal title="Appearance" onClose={onClose} wide>
      <div className="appearance">
        <section>
          <h4>Theme</h4>
          <div className="theme-grid">
            {PRESETS.map((p) => {
              const v = { ...PRESETS[0].vars, ...p.vars };
              const bg = v["--bg"] ?? "#0e1014";
              const panel = v["--panel"] ?? "#15181e";
              const accent = v["--accent"] ?? "#7c8cff";
              const text = v["--text"] ?? "#e7e9ee";
              return (
                <button key={p.id} className={`theme-card ${t.preset === p.id ? "on" : ""}`} onClick={() => set({ preset: p.id })}>
                  <span className="theme-mini" style={{ background: bg }}>
                    <span style={{ background: panel }} />
                    <span>
                      <i style={{ background: text, opacity: 0.8 }} />
                      <i style={{ background: text, opacity: 0.35, width: "70%" }} />
                      <i style={{ background: accent, width: "40%" }} />
                    </span>
                  </span>
                  {p.name}
                </button>
              );
            })}
          </div>
        </section>

        <section>
          <h4>Accent colour</h4>
          <p className="muted small">Buttons, highlights and folder colour.</p>
          <div className="accent-row">
            <button className={`accent-dot theme-own ${t.accent === null ? "on" : ""}`} title="The theme's own colour" onClick={() => set({ accent: null })}>
              Auto
            </button>
            {ACCENTS.map((c) => (
              <button key={c} className={`accent-dot ${t.accent === c ? "on" : ""}`} style={{ background: c }} title={c} onClick={() => set({ accent: c })} />
            ))}
            <label className="accent-dot custom" title="Any colour">
              <input type="color" value={t.accent ?? "#7c8cff"} onChange={(e) => set({ accent: e.target.value })} />
              +
            </label>
          </div>
        </section>

        <section>
          <h4>App text</h4>
          <div className="appearance-row">
            <label>Font</label>
            <select value={t.uiFont} onChange={(e) => set({ uiFont: e.target.value })}>
              {UI_FONTS.map((f) => (
                <option key={f.label} value={f.value} style={{ fontFamily: f.value || undefined }}>
                  {f.label}
                </option>
              ))}
            </select>
          </div>
          <div className="appearance-row">
            <label>Size</label>
            <Segmented
              value={t.zoom}
              options={[
                [0.9, "Small"],
                [1, "Normal"],
                [1.1, "Large"],
                [1.25, "Larger"],
              ]}
              onChange={(zoom) => set({ zoom })}
            />
          </div>
        </section>

        <section>
          <h4>Notes</h4>
          <div className="appearance-row">
            <label>Font</label>
            <select value={t.noteFont} onChange={(e) => set({ noteFont: e.target.value })}>
              {NOTE_FONTS.map((f) => (
                <option key={f.label} value={f.value} style={{ fontFamily: f.value || undefined }}>
                  {f.label}
                </option>
              ))}
            </select>
          </div>
          <div className="appearance-row">
            <label>Text size</label>
            <Segmented
              value={t.noteSize}
              options={[
                [14, "S"],
                [15.5, "M"],
                [17, "L"],
                [19, "XL"],
              ]}
              onChange={(noteSize) => set({ noteSize })}
            />
          </div>
          <div className="appearance-row">
            <label>Line spacing</label>
            <Segmented
              value={t.noteLine}
              options={[
                [1.45, "Tight"],
                [1.7, "Normal"],
                [2, "Airy"],
              ]}
              onChange={(noteLine) => set({ noteLine })}
            />
          </div>
          <div className="appearance-row">
            <label>Page width</label>
            <Segmented
              value={t.noteWidth}
              options={[
                ["narrow", "Narrow"],
                ["normal", "Normal"],
                ["wide", "Wide"],
                ["full", "Full"],
              ]}
              onChange={(noteWidth) => set({ noteWidth })}
            />
          </div>
          <div className="appearance-row">
            <label>Page colour</label>
            <Segmented
              value={t.paper}
              options={[
                ["theme", "Theme"],
                ["white", "White paper"],
                ["sepia", "Sepia"],
                ["dark", "Dark"],
              ]}
              onChange={(paper) => set({ paper })}
            />
          </div>
          <div className={`note-sample paper-sample-${t.paper}`} style={{ fontFamily: t.noteFont || undefined, fontSize: t.noteSize, lineHeight: t.noteLine }}>
            <b>Sample note</b>
            <br />
            The quick brown fox jumps over the lazy dog. <mark>Highlighted words</mark> look like this.
          </div>
        </section>
      </div>
      <div className="form-actions">
        <button className="btn ghost" onClick={() => set(DEFAULT_THEME)}>
          Reset to default
        </button>
        <button className="btn primary" onClick={onClose}>
          Done
        </button>
      </div>
    </Modal>
  );
}
