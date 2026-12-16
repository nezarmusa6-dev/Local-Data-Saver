import React from "react";
import ReactDOM from "react-dom/client";
import { getCurrentWindow } from "@tauri-apps/api/window";
import App from "./App";
import { IS_MOBILE } from "./platform";
import { applyTheme, loadTheme } from "./theme";

// Whiteboard fonts are bundled in /fonts so drawing works with no internet connection.
window.EXCALIDRAW_ASSET_PATH = "/";

if (IS_MOBILE) document.documentElement.classList.add("is-mobile");
// Before the first paint, so the chosen theme shows without a flash of the default one.
applyTheme(loadTheme());

/** The draw / snip shortcuts open this page in see-through windows labelled "overlay-…". */
function windowLabel(): string {
  try {
    return getCurrentWindow().label;
  } catch {
    return "main";
  }
}

const root = ReactDOM.createRoot(document.getElementById("root") as HTMLElement);
const label = windowLabel();
if (label.startsWith("overlay-")) {
  document.documentElement.classList.add("overlay-window");
  import("./components/Overlay").then(({ Overlay }) =>
    root.render(
      <React.StrictMode>
        <Overlay kind={label === "overlay-snip" ? "snip" : "draw"} />
      </React.StrictMode>,
    ),
  );
} else {
  root.render(
    <React.StrictMode>
      <App />
    </React.StrictMode>,
  );
}
