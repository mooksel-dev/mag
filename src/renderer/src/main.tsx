import React from "react";
import { createRoot } from "react-dom/client";
import "./ui/tokens.css";
import "@xterm/xterm/css/xterm.css";
import "./theme.css";
import "./styles.css";
import { App } from "./app.tsx";
import { Crash } from "./crash.tsx";

/** How the window looked while the app was "mag v3": its settings came over (settings.ts), under their old names. */
for (const key of Object.keys(localStorage).filter(k => k.startsWith("mag-v3."))) {
  const now = key.replace("mag-v3.", "mag.");
  if (localStorage.getItem(now) === null) localStorage.setItem(now, localStorage.getItem(key) ?? "");
  localStorage.removeItem(key);
}

const ROOT = document.getElementById("root");
if (!ROOT) throw new Error("No #root");
createRoot(ROOT).render(
  <React.StrictMode>
    <Crash>
      <App />
    </Crash>
  </React.StrictMode>,
);
