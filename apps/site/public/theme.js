// Runs before the first paint, so a saved choice never flashes the other theme.
try {
  const theme = localStorage.getItem("theme");
  if (theme === "dark" || theme === "light") {
    document.documentElement.dataset.theme = theme;
  }
} catch {
  // Storage is blocked. The system setting applies.
}

// `pnpm preview` serves the simulator on :4173 and the site on :4174, built
// exactly as they deploy, so links between them name the live domains. There,
// and only there, a click on such a link stays on this computer. The link is
// changed as it is followed, so links the simulator draws later are covered.
if (location.hostname === "localhost") {
  const local = new Map([
    ["https://loadbeam.io", "http://localhost:4174"],
    ["https://sim.loadbeam.io", "http://localhost:4173"],
  ]);
  const follow = (event) => {
    const link =
      event.target instanceof Element && event.target.closest("a[href]");
    if (!link) return;
    const url = new URL(link.href);
    const to = local.get(url.origin);
    if (to) link.href = to + url.pathname + url.search + url.hash;
  };
  document.addEventListener("click", follow, true);
  document.addEventListener("auxclick", follow, true);
}
