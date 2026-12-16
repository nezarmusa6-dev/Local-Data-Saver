import { useEffect, useState } from "react";
import { api, errText, type BackupInfo } from "../api";
import { Modal } from "./Modals";

/** "2026-12-16 18.30" -> a readable date. */
const label = (name: string) => {
  const m = /^(\d{4})-(\d{2})-(\d{2}) (\d{2})\.(\d{2})/.exec(name);
  if (!m) return name;
  const d = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
  return d.toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
};

export function BackupPanel({ onClose, notify }: { onClose: () => void; notify: (msg: string, error?: boolean) => void }) {
  const [info, setInfo] = useState<BackupInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const load = () => api.backupInfo().then(setInfo).catch((err) => setError(errText(err)));
  useEffect(() => {
    api.backupInfo().then(setInfo).catch((err) => setError(errText(err)));
  }, []);

  const backupNow = async () => {
    setBusy(true);
    setError("");
    try {
      const made = await api.backupNow();
      notify(made ? "Backup finished" : "Nothing changed since the last backup");
      await load();
    } catch (err) {
      setError(errText(err));
    } finally {
      setBusy(false);
    }
  };

  const openFolder = () => api.openBackupFolder().catch((err) => setError(errText(err)));

  return (
    <Modal title="Backups" onClose={onClose}>
      <p className="confirm-text">
        Vault copies everything into the <b>Vault Backup</b> folder once a day (only on days something changed). Each
        backup is a normal folder named by its date. Open the folder to look inside or delete old ones: deleting one
        never affects the others.
      </p>
      {info && (
        <>
          <p className="confirm-text">
            Folder: <code>{info.dir}</code>
          </p>
          <p className="confirm-text">
            {info.running || busy
              ? "Backing up now…"
              : info.backups.length
                ? `${info.backups.length} backup${info.backups.length === 1 ? "" : "s"} · latest ${label(info.backups[0])}`
                : "No backups yet. The first one runs a couple of minutes after Vault starts."}
          </p>
        </>
      )}
      {error && <div className="form-error">{error}</div>}
      <div className="form-actions">
        <button className="btn ghost" disabled={busy || info?.running} onClick={backupNow}>
          Back up now
        </button>
        <button className="btn primary" onClick={openFolder}>
          Open Vault Backup folder
        </button>
      </div>
    </Modal>
  );
}
