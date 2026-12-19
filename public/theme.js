// Runs before the first paint, so a saved choice never flashes the other theme.
try {
  if (localStorage.getItem("theme") === "light") {
    document.documentElement.dataset.theme = "light";
  }
} catch {
  // Storage is blocked. The default theme stays.
}
