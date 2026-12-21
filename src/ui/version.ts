/** The deploy workflow stamps the release version into each page. */
export function readVersion(): string {
  const meta = document.querySelector<HTMLMetaElement>(
    'meta[name="app-version"]',
  );
  return meta?.content ?? "unknown";
}
