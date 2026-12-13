// Excalidraw-based whiteboard + drawing tool. Loaded lazily (it is large), fonts are served locally.
import { useEffect, useRef, useState } from "react";
import { Excalidraw, exportToBlob, serializeAsJSON } from "@excalidraw/excalidraw";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import "@excalidraw/excalidraw/index.css";
import { api, registerFlush } from "../api";
import { Icon } from "../icons";

type Scene = { elements: readonly any[]; appState: any; files: any };

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result as string);
    r.onerror = reject;
    r.readAsDataURL(blob);
  });
}

function parseScene(json: string | null) {
  if (!json) return null;
  try {
    const data = JSON.parse(json);
    return {
      elements: data.elements ?? [],
      appState: { ...(data.appState ?? {}), collaborators: new Map() },
      files: data.files ?? {},
      scrollToContent: true,
    };
  } catch {
    return null;
  }
}

const live = (els: readonly any[]) => els.filter((el) => !el.isDeleted);

/** A whiteboard file (.excalidraw) that saves itself as you draw. */
export function WhiteboardEditor({ path, onSaved }: { path: string; onSaved: () => void }) {
  const [initial, setInitial] = useState<ReturnType<typeof parseScene> | undefined>(undefined);
  const latest = useRef<Scene | null>(null);
  const lastSaved = useRef("");
  const timer = useRef<number | undefined>(undefined);
  const onSavedRef = useRef(onSaved);
  onSavedRef.current = onSaved;
  const [status, setStatus] = useState("Saved");

  useEffect(() => {
    api.readText(path).then((text) => {
      const scene = parseScene(text);
      if (scene) lastSaved.current = serializeAsJSON(scene.elements, scene.appState, scene.files, "local");
      setInitial(scene);
    });
  }, [path]);

  const save = async () => {
    window.clearTimeout(timer.current);
    const s = latest.current;
    if (!s) return;
    const json = serializeAsJSON(s.elements, s.appState, s.files, "local");
    if (json === lastSaved.current) return;
    lastSaved.current = json;
    setStatus("Saving…");
    const data = JSON.parse(json);
    const els = live(s.elements);
    if (els.length) {
      try {
        const blob = await exportToBlob({
          elements: els,
          appState: { ...s.appState, exportBackground: true, exportWithDarkMode: true },
          files: s.files,
          maxWidthOrHeight: 420,
        });
        data.vaultThumbnail = await blobToDataUrl(blob);
      } catch {
        /* thumbnail is optional */
      }
    }
    await api.writeText(path, JSON.stringify(data));
    setStatus("Saved");
    onSavedRef.current();
  };
  const saveRef = useRef(save);
  saveRef.current = save;

  useEffect(() => {
    const unregister = registerFlush(() => saveRef.current());
    return () => {
      unregister();
      void saveRef.current();
    };
  }, []);

  if (initial === undefined) return <div className="viewer-loading">Loading board…</div>;

  return (
    <div className="excalidraw-host">
      <Excalidraw
        theme="dark"
        initialData={initial ?? undefined}
        onChange={(elements, appState, files) => {
          latest.current = { elements, appState, files };
          window.clearTimeout(timer.current);
          timer.current = window.setTimeout(() => saveRef.current(), 900);
        }}
        UIOptions={{ canvasActions: { loadScene: false, saveToActiveFile: false } }}
      />
      <span className="board-status">{status}</span>
    </div>
  );
}

/** Modal drawing pad used inside notes. Returns a PNG plus the editable scene. */
export function DrawModal({
  scene,
  onInsert,
  onClose,
}: {
  scene: string | null;
  onInsert: (r: { src: string; drawing: string }) => void;
  onClose: () => void;
}) {
  const apiRef = useRef<ExcalidrawImperativeAPI | null>(null);
  const [busy, setBusy] = useState(false);
  const initial = parseScene(scene);

  const insert = async () => {
    const x = apiRef.current;
    if (!x) return;
    const elements = live(x.getSceneElements());
    if (!elements.length) return onClose();
    setBusy(true);
    const appState = x.getAppState();
    const files = x.getFiles();
    const blob = await exportToBlob({
      elements,
      appState: { ...appState, exportBackground: true, viewBackgroundColor: "#ffffff", exportWithDarkMode: false, exportScale: 2 },
      files,
      exportPadding: 16,
    });
    onInsert({
      src: await blobToDataUrl(blob),
      drawing: serializeAsJSON(elements, appState, files, "local"),
    });
    onClose();
  };

  return (
    <div className="overlay draw-overlay">
      <div className="draw-modal">
        <div className="modal-head">
          <h2>
            <Icon name="pen" size={16} /> Drawing
          </h2>
          <span className="muted draw-hint">Pen: P · Highlighter: pen + lower opacity · Text: T · Eraser: E</span>
          <div className="form-actions" style={{ margin: 0 }}>
            <button className="btn ghost" onClick={onClose}>
              Cancel
            </button>
            <button className="btn primary" onClick={insert} disabled={busy}>
              {scene ? "Update drawing" : "Insert into note"}
            </button>
          </div>
        </div>
        <div className="excalidraw-host">
          <Excalidraw
            theme="light"
            excalidrawAPI={(a) => {
              apiRef.current = a;
              if (!scene) window.setTimeout(() => a.setActiveTool({ type: "freedraw" }), 50);
            }}
            initialData={initial ?? undefined}
            UIOptions={{ canvasActions: { loadScene: false, saveToActiveFile: false, export: false } }}
          />
        </div>
      </div>
    </div>
  );
}
