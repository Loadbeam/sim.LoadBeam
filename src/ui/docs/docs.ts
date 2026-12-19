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

// Marks the section being read.
const links = new Map(
  [...document.querySelectorAll<HTMLAnchorElement>(".contents a")].map(
    (link) => [link.hash.slice(1), link],
  ),
);
const headings = [...document.querySelectorAll("article h2")];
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
