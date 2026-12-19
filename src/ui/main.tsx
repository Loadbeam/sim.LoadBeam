import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { Landing } from "./landing/Landing.tsx";
import "./fonts/fonts.css";
import "./base.css";
import "./landing/landing.css";

const root = document.getElementById("root");
if (!root) {
  throw new Error("index.html is missing the #root element");
}

createRoot(root).render(
  <StrictMode>
    <Landing version={readVersion()} />
  </StrictMode>,
);

/** The deploy workflow stamps the release version into index.html. */
function readVersion(): string {
  const meta = document.querySelector<HTMLMetaElement>(
    'meta[name="app-version"]',
  );
  return meta?.content ?? "unknown";
}
