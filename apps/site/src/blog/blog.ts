import "@loadbeam/ui/fonts/fonts.css";
import "@loadbeam/ui/base.css";
// Posts read like the docs: the same text, tables, code, trail and pager.
import "../docs/docs.css";
import "./blog.css";
import { currentTheme, onThemeChange, setTheme } from "@loadbeam/ui/theme.ts";
import { addCopyButton } from "../copy.ts";

const toggle = document.querySelector<HTMLButtonElement>(".switch");
const showTheme = () =>
  toggle?.setAttribute("aria-checked", String(currentTheme() === "dark"));
toggle?.addEventListener("click", () =>
  setTheme(currentTheme() === "dark" ? "light" : "dark"),
);
onThemeChange(showTheme);
showTheme();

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
if (headings.length) {
  window.addEventListener("scroll", follow, { passive: true });
  follow();
}

// Commands in a post are meant to be pasted. Sample output has no button.
for (const pre of document.querySelectorAll<HTMLPreElement>("article pre")) {
  if (!pre.querySelector("code.language-text")) addCopyButton(pre);
}

// Copy the link: the page's own address, without any # it was opened at.
const copyLink = document.querySelector<HTMLButtonElement>(".copy-link");
const said = copyLink?.querySelector(".hidden");
copyLink?.addEventListener("click", () => {
  const url = `${window.location.origin}${window.location.pathname}`;
  navigator.clipboard.writeText(url).then(
    () => {
      if (said) said.textContent = "Link copied";
    },
    () => {
      if (said)
        said.textContent = "Couldn't copy. The address bar has the link.";
    },
  );
  window.setTimeout(() => {
    if (said) said.textContent = "";
  }, 3000);
});
