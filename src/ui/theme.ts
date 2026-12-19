export type Theme = "dark" | "light";

const root = document.documentElement;
const system = window.matchMedia("(prefers-color-scheme: dark)");

/** The visitor's choice, or the system setting until they make one. */
export function currentTheme(): Theme {
  const chosen = root.dataset.theme;
  if (chosen === "dark" || chosen === "light") return chosen;
  return system.matches ? "dark" : "light";
}

/** public/theme.js reads the saved value on the next visit. */
export function setTheme(theme: Theme): void {
  root.dataset.theme = theme;
  try {
    localStorage.setItem("theme", theme);
  } catch {
    // Storage is blocked. The choice lasts until the page closes.
  }
}

export function onThemeChange(listener: () => void): () => void {
  const observer = new MutationObserver(listener);
  observer.observe(root, { attributeFilter: ["data-theme"] });
  system.addEventListener("change", listener);
  return () => {
    observer.disconnect();
    system.removeEventListener("change", listener);
  };
}
