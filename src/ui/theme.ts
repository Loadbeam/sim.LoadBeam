export type Theme = "dark" | "light";

const root = document.documentElement;

export function currentTheme(): Theme {
  return root.dataset.theme === "light" ? "light" : "dark";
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
  return () => observer.disconnect();
}
