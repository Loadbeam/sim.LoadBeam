import "../fonts/fonts.css";
import "../base.css";
import "./docs.css";
import { currentTheme, onThemeChange, setTheme } from "../theme.ts";

const toggle = document.querySelector<HTMLButtonElement>(".switch");
const showTheme = () =>
  toggle?.setAttribute("aria-checked", String(currentTheme() === "dark"));
toggle?.addEventListener("click", () =>
  setTheme(currentTheme() === "dark" ? "light" : "dark"),
);
onThemeChange(showTheme);
showTheme();

// The list of sections starts closed, so opening it here never moves the text:
// wide screens give it a column of its own.
const details = document.querySelector("details");
if (details && window.matchMedia("(min-width: 901px)").matches) {
  details.open = true;
}

// The docs were once one page, so old links name a section after #. Send them
// to the page that now holds it, on arrival or when a link changes the #.
const goHome = () => {
  const wanted = decodeURIComponent(window.location.hash.slice(1));
  if (!wanted || document.getElementById(wanted)) return;
  // A subsection's link comes after its section's, and is the closer match.
  const home = [...document.querySelectorAll<HTMLAnchorElement>("[data-was]")]
    .filter((link) => link.dataset.was?.split(" ").includes(wanted))
    .at(-1);
  if (home && home.pathname !== window.location.pathname) {
    window.location.replace(`${home.pathname}#${wanted}`);
  }
};
window.addEventListener("hashchange", goHome);
goHome();

// Marks the heading being read in "On this page".
const links = new Map(
  [
    ...document.querySelectorAll<HTMLAnchorElement>(".on-page a[href^='#']"),
  ].map((link) => [link.hash.slice(1), link]),
);
const headings = [...document.querySelectorAll("article h2[id]")];
const follow = () => {
  const line = window.innerHeight * 0.3;
  const passed = headings.filter(
    (heading) => heading.getBoundingClientRect().top < line,
  );
  const id = (passed.at(-1) ?? headings[0])?.id;
  for (const [key, link] of links) {
    if (key === id) link.setAttribute("aria-current", "true");
    else link.removeAttribute("aria-current");
  }
};
window.addEventListener("scroll", follow, { passive: true });
follow();

// A diagram is drawn for a wide screen; View larger shows it across the window.
// The copy's ids are renamed, so the page never has two of one id.
const viewer = document.createElement("dialog");
viewer.className = "diagram-view";
viewer.setAttribute("aria-label", "Diagram");
const close = document.createElement("button");
close.type = "button";
close.className = "outline";
close.textContent = "Close";
close.addEventListener("click", () => viewer.close());
viewer.addEventListener("click", (event) => {
  if (event.target === viewer) viewer.close();
});
document.body.append(viewer);
for (const button of document.querySelectorAll<HTMLButtonElement>(".enlarge")) {
  button.addEventListener("click", () => {
    const svg = button.parentElement?.querySelector("svg");
    if (!svg) return;
    const copy = svg.cloneNode(true) as SVGSVGElement;
    for (const named of copy.querySelectorAll("[id]")) named.id += "-large";
    for (const part of copy.querySelectorAll("[marker-end]")) {
      const end = part.getAttribute("marker-end") ?? "";
      part.setAttribute("marker-end", end.replace(/\)$/, "-large)"));
    }
    const label = copy.getAttribute("aria-labelledby") ?? "";
    copy.setAttribute(
      "aria-labelledby",
      label
        .split(" ")
        .map((id) => `${id}-large`)
        .join(" "),
    );
    viewer.replaceChildren(close, copy);
    viewer.showModal();
  });
}

// Every example on these pages is meant to be pasted, so each gets the icon
// button the cockpit's snippets have. Where the clipboard is refused, the code
// is selected for Ctrl+C instead.
const SVG = "http://www.w3.org/2000/svg";
const icon = (copied: boolean) => {
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("aria-hidden", "true");
  const shapes: [string, Record<string, string>][] = copied
    ? [["path", { d: "M3 8.5l3 3 7-7" }]]
    : [
        ["rect", { x: "5", y: "5", width: "9", height: "9" }],
        ["path", { d: "M11 5V2H2v9h3" }],
      ];
  for (const [name, attributes] of shapes) {
    const shape = document.createElementNS(SVG, name);
    for (const [key, value] of Object.entries(attributes)) {
      shape.setAttribute(key, value);
    }
    svg.append(shape);
  }
  return svg;
};
// Sample output is there to read, so it has none.
for (const pre of document.querySelectorAll<HTMLPreElement>("article pre")) {
  if (pre.querySelector("code.language-text")) continue;
  const wrap = document.createElement("div");
  wrap.className = "code";
  pre.before(wrap);
  wrap.append(pre);
  const button = document.createElement("button");
  button.type = "button";
  button.className = "copy";
  button.setAttribute("aria-label", "Copy");
  button.title = "Copy";
  button.append(icon(false));
  const status = document.createElement("span");
  status.className = "hidden";
  status.setAttribute("aria-live", "polite");
  button.append(status);
  let timer: number | undefined;
  const show = (words: string, copied: boolean) => {
    status.textContent = words;
    button.firstElementChild?.replaceWith(icon(copied));
    window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      status.textContent = "";
      button.firstElementChild?.replaceWith(icon(false));
    }, 2000);
  };
  const select = () => {
    window.getSelection()?.selectAllChildren(pre);
    show("Selected: press Ctrl+C", false);
  };
  button.addEventListener("click", () => {
    const text = pre.textContent ?? "";
    if (navigator.clipboard) {
      navigator.clipboard
        .writeText(text)
        .then(() => show("Copied", true), select);
    } else {
      select();
    }
  });
  wrap.append(button);
}
