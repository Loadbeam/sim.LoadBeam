import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import "@loadbeam/ui/fonts/fonts.css";
import "@loadbeam/ui/base.css";
import "./stacks.css";
import "./live.css";
import "./breaks.css";
import "./mark.css";
import "./targets.css";
import "./failures.css";
import "./deck.css";
import "./finish.css";
import "./export.css";
import "./folding.css";
import "./tour.css";
// Last, because it changes the others on small screens.
import "./app.css";

const root = document.getElementById("root");
if (!root) {
  throw new Error("app/index.html is missing the #root element");
}
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
