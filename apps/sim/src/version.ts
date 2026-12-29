/** The deploy workflow stamps the release version into each page. */
export function readVersion(): string {
  const meta = document.querySelector<HTMLMetaElement>(
    'meta[name="app-version"]',
  );
  return meta?.content ?? "unknown";
}

/**
 * A merge that makes no release still deploys, so git describe adds the
 * commits since the tag and the commit, as in 0.5.0-11-g0568fdb. Visitors see
 * the release; the exact build stays in the tooltip.
 */
export function releaseOf(version: string): string {
  return version.replace(/^(\d+\.\d+\.\d+)(?:-\d+-g[0-9a-f]+)?$/, "$1");
}
