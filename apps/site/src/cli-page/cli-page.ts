import "@loadbeam/ui/fonts/fonts.css";
import "@loadbeam/ui/base.css";
import "../landing/landing.css";
import "./cli-page.css";
import { currentTheme, onThemeChange, setTheme } from "@loadbeam/ui/theme.ts";
import { addCopyButton } from "../copy.ts";
import { startGlobe } from "../globe/globe.ts";
import { playPipeline } from "./pipeline.ts";
import { playTerminal } from "./terminal.ts";

const toggle = document.querySelector<HTMLButtonElement>(".switch");
const showTheme = () =>
  toggle?.setAttribute("aria-checked", String(currentTheme() === "dark"));
toggle?.addEventListener("click", () =>
  setTheme(currentTheme() === "dark" ? "light" : "dark"),
);
onThemeChange(showTheme);
showTheme();

// Keyboard users can only scroll what they can focus, as in the docs.
for (const pre of document.querySelectorAll<HTMLPreElement>("main pre")) {
  pre.tabIndex = 0;
}

// The commands and files are meant to be pasted; sample output is not.
for (const pre of document.querySelectorAll<HTMLPreElement>(
  ".cli-install pre, .cli-code:not(.cli-sample) pre",
)) {
  addCopyButton(pre);
}

const hero = document.querySelector<HTMLElement>(".cli-hero");
const field = hero?.querySelector<HTMLCanvasElement>(".hero-globe");
const words = hero?.querySelector<HTMLElement>(".cli-hero-copy");
const globe = hero && field && words ? startGlobe(field, hero, words) : null;

const terminal = document.querySelector<HTMLElement>(".cli-term");
if (terminal) playTerminal(terminal, (paused) => globe?.setPaused(paused));

const pipeline = document.querySelector<HTMLElement>(".cli-pipeline");
if (pipeline) playPipeline(pipeline);
