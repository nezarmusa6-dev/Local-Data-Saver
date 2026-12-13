import { useEffect, useState } from "react";
import { getVersion } from "@tauri-apps/api/app";
import { Modal } from "./Modals";

/** Phone: how to get a newer version (made on the PC, sent over as an .apk file). */
export function PhoneUpdatePanel({ onClose }: { onClose: () => void }) {
  const [version, setVersion] = useState("");
  useEffect(() => {
    getVersion().then(setVersion);
  }, []);
  return (
    <Modal title="App updates" onClose={onClose}>
      <div className="update-panel">
        <div className="update-version">Vault {version}</div>
        <ol className="phone-steps">
          <li>
            On your PC, open Vault → <b>Update</b>, tick <b>Also make the phone app</b>, and update.
          </li>
          <li>
            Click <b>Show phone file</b> and send that <b>Vault-….apk</b> to this phone (cable, Drive, a chat to
            yourself…).
          </li>
          <li>
            Tap the file here and choose <b>Install</b>.
          </li>
        </ol>
        <div className="muted small">
          Installing over this version keeps all your notes and files. Don't uninstall the app: that deletes them. Delete
          the .apk from Downloads afterwards to save space.
        </div>
      </div>
    </Modal>
  );
}
