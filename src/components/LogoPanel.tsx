import { useRef, useState } from "react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { api, attachBlob, errText } from "../api";
import { setFolderIcon } from "../folderIcons";
import { IS_MOBILE } from "../platform";
import { Modal } from "./Modals";
import { FolderGlyph } from "./TypeIcon";

const EMOJI: [string, string][] = [
  ["Work & study", "💼 📊 📈 📝 📚 🎓 🧠 💡 📌 📎 🗂️ 🗃️ 📁 🏢 🖥️ 💻 ⌨️ 🧾 📅 ⏰"],
  ["Life", "🏠 🛒 🍳 🍕 ☕ 🧺 💊 🏥 💪 🧘 🛌 👶 🐶 🐱 🌱 🌻 🎁 💌 ❤️ ⭐"],
  ["Money & docs", "💰 💳 🏦 🧮 📄 📑 🪪 🛂 🔑 🔒 🛡️ ⚖️ 🧷 📬 📦 🏷️"],
  ["Travel & fun", "✈️ 🧳 🗺️ 🏖️ 🏔️ 🚗 🚆 ⛺ 🎮 🎬 🎵 🎨 📷 ⚽ 🏀 🎉"],
  ["Symbols", "🔴 🟠 🟡 🟢 🔵 🟣 ⚫ ⚪ ✅ ❗ ❓ 🔥 ✨ 💎 🚀 🌙"],
];
const PICTURES = ["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "ico", "avif"];

/** Choose a folder's logo: an emoji, or any picture (copied into the vault). */
export function LogoPanel({ path, name, onClose, notify }: { path: string; name: string; onClose: () => void; notify: (msg: string, error?: boolean) => void }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [custom, setCustom] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);

  const apply = async (icon: string | null, msg: string) => {
    setBusy(true);
    setError("");
    try {
      await setFolderIcon(path, icon);
      notify(msg);
      onClose();
    } catch (err) {
      setError(errText(err));
      setBusy(false);
    }
  };

  const pickPicture = async () => {
    if (IS_MOBILE) return fileInput.current?.click();
    const picked = await openDialog({ multiple: false, title: "Choose a logo picture", filters: [{ name: "Pictures", extensions: PICTURES }] });
    if (typeof picked !== "string") return;
    setBusy(true);
    try {
      const [att] = await api.attachFiles([picked]);
      await apply(`img:${att.path}`, "Logo updated");
    } catch (err) {
      setError(errText(err));
      setBusy(false);
    }
  };

  return (
    <Modal title={`Logo for “${name}”`} onClose={onClose} wide>
      <div className="logo-current">
        <FolderGlyph size={44} path={path} />
        <div>
          <b>{name}</b>
          <span className="muted small">Pick an emoji, or use your own picture.</span>
        </div>
        <div className="logo-actions">
          <button className="btn primary" disabled={busy} onClick={pickPicture}>
            Choose a picture…
          </button>
          <button className="btn ghost" disabled={busy} onClick={() => apply(null, "Logo removed")}>
            Remove
          </button>
        </div>
      </div>
      {EMOJI.map(([group, list]) => (
        <div key={group} className="logo-group">
          <span className="muted small">{group}</span>
          <div className="logo-grid">
            {list.split(" ").map((e) => (
              <button key={e} className="logo-pick" disabled={busy} onClick={() => apply(`emoji:${e}`, "Logo updated")}>
                {e}
              </button>
            ))}
          </div>
        </div>
      ))}
      <div className="logo-custom">
        <input
          value={custom}
          maxLength={12}
          placeholder="Or type / paste any emoji (Win + . opens the emoji keyboard)"
          onChange={(e) => setCustom(e.target.value)}
        />
        <button className="btn ghost" disabled={busy || !custom.trim()} onClick={() => apply(`emoji:${custom.trim()}`, "Logo updated")}>
          Use
        </button>
      </div>
      {error && <div className="form-error">{error}</div>}
      <input
        ref={fileInput}
        type="file"
        accept="image/*"
        hidden
        onChange={async (e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (!f) return;
          try {
            const att = await attachBlob(f);
            await apply(`img:${att.path}`, "Logo updated");
          } catch (err) {
            setError(errText(err));
          }
        }}
      />
    </Modal>
  );
}
