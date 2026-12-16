import { useEffect, useRef, useState, type ReactNode } from "react";
import { errText, type FolderNode } from "../api";
import { Icon } from "../icons";

export function Modal({
  title,
  onClose,
  children,
  wide,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${wide ? "wide" : ""}`} role="dialog" aria-label={title}>
        <div className="modal-head">
          <h2>{title}</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Close">
            <Icon name="close" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export interface Field {
  key: string;
  label: string;
  placeholder?: string;
  initial?: string;
  multiline?: boolean;
  required?: boolean;
  options?: string[];
}

export function FormModal({
  title,
  fields,
  submitLabel = "Save",
  onSubmit,
  onClose,
}: {
  title: string;
  fields: Field[];
  submitLabel?: string;
  onSubmit: (values: Record<string, string>) => Promise<void>;
  onClose: () => void;
}) {
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(fields.map((f) => [f.key, f.initial ?? ""])),
  );
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const firstRef = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null);

  useEffect(() => {
    firstRef.current?.focus();
    if (firstRef.current instanceof HTMLInputElement) firstRef.current.select();
  }, []);

  const submit = async () => {
    const missing = fields.find((f) => f.required && !values[f.key]?.trim());
    if (missing) return setError(`${missing.label} is required`);
    setBusy(true);
    setError("");
    try {
      await onSubmit(values);
      onClose();
    } catch (err) {
      setError(errText(err));
      setBusy(false);
    }
  };

  return (
    <Modal title={title} onClose={onClose}>
      <form
        className="form"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        {fields.map((f, i) => (
          <label key={f.key} className="field">
            <span>{f.label}</span>
            {f.multiline ? (
              <textarea
                ref={i === 0 ? (el) => void (firstRef.current = el) : undefined}
                rows={7}
                placeholder={f.placeholder}
                value={values[f.key]}
                onChange={(e) => setValues({ ...values, [f.key]: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) submit();
                }}
              />
            ) : (
              <input
                ref={i === 0 ? (el) => void (firstRef.current = el) : undefined}
                placeholder={f.placeholder}
                value={values[f.key]}
                list={f.options ? `opts-${f.key}` : undefined}
                onChange={(e) => setValues({ ...values, [f.key]: e.target.value })}
              />
            )}
            {f.options && (
              <datalist id={`opts-${f.key}`}>
                {f.options.map((o) => (
                  <option key={o} value={o} />
                ))}
              </datalist>
            )}
          </label>
        ))}
        {error && <div className="form-error">{error}</div>}
        <div className="form-actions">
          <button type="button" className="btn ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn primary" disabled={busy}>
            {submitLabel}
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function ConfirmModal({
  title,
  message,
  confirmLabel,
  onConfirm,
  onClose,
}: {
  title: string;
  message: string;
  confirmLabel: string;
  onConfirm: () => Promise<void>;
  onClose: () => void;
}) {
  const [error, setError] = useState("");
  return (
    <Modal title={title} onClose={onClose}>
      <p className="confirm-text">{message}</p>
      {error && <div className="form-error">{error}</div>}
      <div className="form-actions">
        <button className="btn ghost" onClick={onClose}>
          Cancel
        </button>
        <button
          className="btn danger"
          autoFocus
          onClick={async () => {
            try {
              await onConfirm();
              onClose();
            } catch (err) {
              setError(errText(err));
            }
          }}
        >
          {confirmLabel}
        </button>
      </div>
    </Modal>
  );
}

function flatten(nodes: FolderNode[], depth = 0, out: { path: string; name: string; depth: number }[] = []) {
  for (const n of nodes) {
    out.push({ path: n.path, name: n.name, depth });
    flatten(n.children, depth + 1, out);
  }
  return out;
}

export function MoveModal({
  itemName,
  itemPaths,
  folders,
  onMove,
  onClose,
}: {
  itemName: string;
  /** What is being moved: folders can't go into themselves. */
  itemPaths: string[];
  folders: FolderNode[];
  onMove: (dest: string) => Promise<void>;
  onClose: () => void;
}) {
  const [error, setError] = useState("");
  const options = [{ path: "", name: "Vault (top level)", depth: 0 }, ...flatten(folders, 1)].filter(
    (f) => !itemPaths.some((p) => f.path === p || f.path.startsWith(p + "/")),
  );
  return (
    <Modal title={`Move ${itemName}`} onClose={onClose}>
      <div className="folder-pick">
        {options.map((f) => (
          <button
            key={f.path || "__root"}
            className="folder-pick-row"
            style={{ paddingLeft: 12 + f.depth * 16 }}
            onClick={async () => {
              try {
                await onMove(f.path);
                onClose();
              } catch (err) {
                setError(errText(err));
              }
            }}
          >
            <Icon name={f.path ? "folder" : "home"} size={16} />
            {f.name}
          </button>
        ))}
      </div>
      {error && <div className="form-error">{error}</div>}
    </Modal>
  );
}
