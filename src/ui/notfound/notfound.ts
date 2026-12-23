import "../fonts/fonts.css";
import "./notfound.css";

import { type Line, PROMPT, pathOf, script } from "./plan.ts";

const log = document.querySelector<HTMLElement>(".log");
const end = document.querySelector<HTMLElement>(".end");
const again = document.querySelector<HTMLButtonElement>(".again");
const still = window.matchMedia("(prefers-reduced-motion: reduce)");

function lineOf({ text, ink, bold }: Pick<Line, "text" | "ink" | "bold">) {
  const p = document.createElement("p");
  p.textContent = text;
  if (ink !== "text") p.classList.add(ink);
  if (bold) p.classList.add("bold");
  return p;
}

function run() {
  if (!log || !end) return;
  const lines = script(pathOf(location.pathname));
  const prompt = lineOf({ text: "", ink: "warn", bold: true });
  log.replaceChildren(prompt);
  end.hidden = true;
  let timer = 0;
  let typed = 0;
  let shown = 0;
  const finish = () => {
    window.clearTimeout(timer);
    prompt.textContent = PROMPT;
    log.append(...lines.slice(shown).map(lineOf));
    shown = lines.length;
    log.classList.remove("running");
    end.hidden = false;
    if (again) again.hidden = false;
    document.removeEventListener("keydown", finish);
    log.removeEventListener("click", finish);
    // To the very bottom, so the way out is in full view.
    window.scrollTo(0, document.documentElement.scrollHeight);
  };
  if (still.matches) {
    finish();
    return;
  }
  log.classList.add("running");
  // Anyone impatient can skip to the end, with a key or a click.
  document.addEventListener("keydown", finish);
  log.addEventListener("click", finish);
  const next = () => {
    const line = lines[shown];
    if (!line) {
      finish();
      return;
    }
    log.append(lineOf(line));
    shown += 1;
    log.lastElementChild?.scrollIntoView({ block: "nearest" });
    timer = window.setTimeout(next, line.wait);
  };
  const type = () => {
    typed += 1;
    prompt.textContent = PROMPT.slice(0, typed);
    timer = window.setTimeout(
      typed < PROMPT.length ? type : next,
      typed < PROMPT.length ? 55 + Math.random() * 60 : 400,
    );
  };
  timer = window.setTimeout(type, 600);
}

again?.addEventListener("click", run);
run();
