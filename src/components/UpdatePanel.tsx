import { useEffect, useRef, useState } from "react";
import { errText, flushAll, updates, type UpdateStatus } from "../api";
import { Icon } from "../icons";
import { Modal } from "./Modals";

function elapsed(fromMs: number): string {
  const s = Math.max(0, Math.floor((Date.now() - fromMs) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** Rebuilds the app from its source folder and installs the result, all on this PC. */
export function UpdatePanel({ onClose }: { onClose: () => void }) {
  const [st, setSt] = useState<UpdateStatus | null>(null);
  const [withPhone, setWithPhone] = useState(() => localStorage.getItem("vault.buildPhone") !== "0");
  const [error, setError] = useState("");
  const [, tick] = useState(0);
  const logRef = useRef<HTMLPreElement>(null);

  useEffect(() => {
    let alive = true;
    const load = () => {
      updates.status().then((s) => alive && setSt(s)).catch((e) => setError(errText(e)));
    };
    load();
    const t = window.setInterval(() => {
      load();
      tick((n) => n + 1);
    }, 1000);
    return () => {
      alive = false;
      window.clearInterval(t);
    };
  }, []);

  useEffect(() => {
    logRef.current?.scrollTo({ top: logRef.current.scrollHeight });
  }, [st?.log.length]);

  if (!st) return null;

  const start = async () => {
    setError("");
    try {
      await updates.start(withPhone && st.android_ready);
      setSt(await updates.status());
    } catch (e) {
      setError(errText(e));
    }
  };

  const install = async () => {
    setError("");
    try {
      await flushAll(); // save any open note before the app closes
      await updates.install();
    } catch (e) {
      setError(errText(e));
    }
  };

  const lastLines = st.log.slice(-14).join("\n");

  return (
    <Modal title="App updates" onClose={onClose} wide>
      <div className="update-panel">
        <div className="update-row">
          <div>
            <div className="update-version">Vault {st.version}</div>
            <div className="muted small">
              {!st.project_found
                ? "Source folder not found, so updates can't be built on this PC."
                : st.changes_pending
                  ? "There are code changes that aren't in this version yet."
                  : "This version includes all current code changes."}
            </div>
          </div>
          {st.phase !== "building" && st.phase !== "ready" && (
            <button className="btn primary" onClick={start} disabled={!st.project_found}>
              <Icon name="upload" size={15} /> {st.changes_pending ? "Build & install update" : "Rebuild anyway"}
            </button>
          )}
        </div>

        {st.phase === "building" && (
          <div className="update-state building">
            <span className="spinner" /> Building the new version… {elapsed(st.started_ms)}
            <span className="muted small"> · usually 2–5 minutes · you can close this and keep working</span>
          </div>
        )}
        {st.phase === "ready" && (
          <div className="update-state ready">
            <div>
              <strong>Update ready.</strong> Installing closes Vault for a few seconds and reopens it. Your vault
              data is not touched.
            </div>
            <button className="btn primary" onClick={install}>
              Install &amp; restart
            </button>
          </div>
        )}
        {st.phase === "failed" && (
          <div className="update-state failed">
            The build failed, so nothing was installed and this version keeps working. The log below shows why.
          </div>
        )}
        {error && <div className="form-error">{error}</div>}

        {st.log.length > 0 && <pre className="update-log" ref={logRef}>{lastLines}</pre>}

        <div className="phone-section">
          <div className="phone-head">
            <Icon name="phone" size={18} />
            <strong>Phone app</strong>
          </div>
          {st.android_ready ? (
            <label className="check-row">
              <input
                type="checkbox"
                checked={withPhone}
                onChange={(e) => {
                  setWithPhone(e.target.checked);
                  localStorage.setItem("vault.buildPhone", e.target.checked ? "1" : "0");
                }}
              />
              Also make the phone app (.apk) when updating (adds about 5 minutes)
            </label>
          ) : (
            <div className="muted small">Android build tools aren't installed on this PC, so only the PC app is built.</div>
          )}
          <div className="share-row">
            <div className="small">
              {st.phone_apk ? (
                <>
                  Phone app file ready: <b>Vault-{st.phone_apk}.apk</b>
                </>
              ) : (
                <span className="muted">No phone app file yet.</span>
              )}
            </div>
            <button className="btn" disabled={!st.phone_apk} onClick={() => updates.revealPhoneApk().catch((e) => setError(errText(e)))}>
              <Icon name="phone" size={15} /> Show phone file
            </button>
          </div>
          {st.phone_apk && (
            <div className="muted small">
              Send this file to your phone (cable, Drive, chat…), tap it and choose <b>Install</b>. It updates the app
              and keeps your phone's notes.
            </div>
          )}
        </div>

        <div className="muted small update-foot">
          Builds from <code>{st.project_dir}</code>. Nothing is downloaded from the internet except build tools'
          own packages if they are missing.
        </div>
      </div>
    </Modal>
  );
}
