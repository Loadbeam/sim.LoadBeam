import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { Landing } from "./landing/Landing.tsx";
import { readVersion } from "./version.ts";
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
