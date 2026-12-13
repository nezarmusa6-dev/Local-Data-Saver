import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { IS_MOBILE } from "./platform";

// Whiteboard fonts are bundled in /fonts so drawing works with no internet connection.
window.EXCALIDRAW_ASSET_PATH = "/";

if (IS_MOBILE) document.documentElement.classList.add("is-mobile");

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
