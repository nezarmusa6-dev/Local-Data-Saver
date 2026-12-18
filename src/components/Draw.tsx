// Excalidraw-based whiteboard + drawing tool. Loaded lazily (it is large), fonts are served locally.
import { useEffect, useRef, useState } from "react";
import { Excalidraw, exportToBlob, serializeAsJSON } from "@excalidraw/excalidraw";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import "@excalidraw/excalidraw/index.css";
import { api, registerFlush } from "../api";
import { Icon } from "../icons";
import { PAPERS, paperOf, paperStyle } from "../paper";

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
  // Paper behind the board (white, black, lined, grid, dots…). Saved in the file as `vaultPaper`.
  // "" = Excalidraw's own plain background (older boards).
  const [paperKey, setPaperKey] = useState("");
  const paperRef = useRef("");
  paperRef.current = paperKey;
  const [paperMenu, setPaperMenu] = useState(false);
  const xApi = useRef<ExcalidrawImperativeAPI | null>(null);
  const paperEl = useRef<HTMLDivElement>(null);
  const view = useRef<{ x: number; y: number; z: number }>({ x: 0, y: 0, z: 1 });
  const latest = useRef<Scene | null>(null);
  const lastSaved = useRef("");
  const timer = useRef<number | undefined>(undefined);
  const onSavedRef = useRef(onSaved);
  onSavedRef.current = onSaved;
  const [status, setStatus] = useState("Saved");

  useEffect(() => {
    api.readText(path).then((text) => {
      const scene = parseScene(text);
      let saved = "";
      try {
        saved = JSON.parse(text)?.vaultPaper ?? "";
      } catch {
        /* new board */
      }
      if (scene && saved) scene.appState.viewBackgroundColor = "transparent";
      if (scene) lastSaved.current = saved + serializeAsJSON(scene.elements, scene.appState, scene.files, "local");
      setPaperKey(saved);
      setInitial(scene);
    });
  }, [path]);

  const save = async () => {
    window.clearTimeout(timer.current);
    const s = latest.current;
    if (!s) return;
    const json = serializeAsJSON(s.elements, s.appState, s.files, "local");
    const key = paperRef.current;
    if (key + json === lastSaved.current) return;
    lastSaved.current = key + json;
    setStatus("Saving…");
    const data = JSON.parse(json);
    if (key) data.vaultPaper = key;
    const paper = key ? paperOf(key) : null;
    const els = live(s.elements);
    if (els.length) {
      try {
        const blob = await exportToBlob({
          elements: els,
          appState: paper
            ? { ...s.appState, exportBackground: true, viewBackgroundColor: paper.base, exportWithDarkMode: false }
            : { ...s.appState, exportBackground: true, exportWithDarkMode: true },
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

  /** Keeps the paper pattern locked to the drawing while you pan and zoom. */
  const placePaper = () => {
    const el = paperEl.current;
    if (!el || !paperRef.current) return;
    const { x, y, z } = view.current;
    Object.assign(el.style, paperStyle(paperOf(paperRef.current), z, [x * z, y * z]));
  };
  useEffect(placePaper, [paperKey]);

  const pickPaper = (key: string) => {
    setPaperKey(key);
    paperRef.current = key;
    const x = xApi.current;
    // A transparent canvas lets the paper show through; dark paper uses the dark theme so ink stays visible.
    if (x) x.updateScene({ appState: { viewBackgroundColor: key ? "transparent" : "#ffffff" } });
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => saveRef.current(), 300);
  };

  const addText = () => {
    xApi.current?.setActiveTool({ type: "text" });
  };

  if (initial === undefined) return <div className="viewer-loading">Loading board…</div>;

  const paper = paperKey ? paperOf(paperKey) : null;
  return (
    <div className="excalidraw-host">
      {paper && <div ref={paperEl} className="board-paper" />}
      <Excalidraw
        theme={paper && !paper.dark ? "light" : "dark"}
        initialData={initial ?? undefined}
        excalidrawAPI={(a) => {
          xApi.current = a;
          const st = a.getAppState();
          view.current = { x: st.scrollX, y: st.scrollY, z: st.zoom.value };
          window.setTimeout(placePaper, 0);
        }}
        onScrollChange={(x, y, zoom) => {
          view.current = { x, y, z: zoom.value };
          placePaper();
        }}
        onChange={(elements, appState, files) => {
          latest.current = { elements, appState, files };
          window.clearTimeout(timer.current);
          timer.current = window.setTimeout(() => saveRef.current(), 900);
        }}
        UIOptions={{ canvasActions: { loadScene: false, saveToActiveFile: false } }}
      />
      <div className="board-extras">
        <button className="board-btn" onClick={addText} title="Add text: click on the board where it should go (shortcut T, or double-click the board)">
          <Icon name="text" size={15} /> Text
        </button>
        <button className={`board-btn ${paperMenu ? "on" : ""}`} onClick={() => setPaperMenu((v) => !v)} title="Board background">
          <Icon name="paper" size={15} /> Background
        </button>
        {paperMenu && (
          <div className="nb-pop board-paper-pop">
            <div className="nb-pop-title">Board background</div>
            <div className="paper-grid">
              <button className={`paper-swatch ${!paperKey ? "on" : ""}`} onClick={() => pickPaper("")} title="Plain (theme)">
                <span style={{ background: "#121212" }} />
                <small>Default</small>
              </button>
              {PAPERS.map((p) => (
                <button key={p.key} className={`paper-swatch ${paperKey === p.key ? "on" : ""}`} onClick={() => pickPaper(p.key)} title={p.label}>
                  <span style={paperStyle(p, 0.5)} />
                  <small>{p.label}</small>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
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
