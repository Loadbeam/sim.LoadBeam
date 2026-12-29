// Runs before the first paint, so a saved choice never flashes the other theme.
try {
  const theme = localStorage.getItem("theme");
  if (theme === "dark" || theme === "light") {
    document.documentElement.dataset.theme = theme;
  }
} catch {
  // Storage is blocked. The system setting applies.
}
