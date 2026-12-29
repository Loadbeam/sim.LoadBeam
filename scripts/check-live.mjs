// Confirms that a deploy is really being served: right version, right headers.
// Retries because a new hostname needs a few minutes to get its certificate.
//   node scripts/check-live.mjs URL VERSION MINUTES PAGE...
// Each page named, such as "" for the home page or "app/", must carry the
// version, which the stamp wrote into it.
const [url = "", version = "", minutes = "10", ...PAGES] =
  process.argv.slice(2);
const deadline = Date.now() + Number(minutes) * 60_000;
if (PAGES.length === 0) throw new Error("Name the pages to check.");

async function problem() {
  for (const page of PAGES) {
    const found = await problemWith(new URL(page, url).href);
    if (found) return `${page || "/"}: ${found}`;
  }
  return null;
}

/** @param {string} address */
async function problemWith(address) {
  try {
    const response = await fetch(address, {
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });
    const html = await response.text();
    const policy = response.headers.get("content-security-policy") ?? "";
    if (response.status !== 200) return `status ${response.status}`;
    if (!html.includes(`name="app-version" content="${version}"`))
      return `version ${version} is not live yet`;
    if (!policy.includes("default-src 'none'"))
      return "the content security policy is missing";
    return null;
  } catch (error) {
    const cause = error instanceof Error ? error.cause : undefined;
    return cause instanceof Error ? cause.message : String(error);
  }
}

for (;;) {
  const found = await problem();
  if (!found) {
    console.log(`${url} is serving ${version}`);
    break;
  }
  if (Date.now() > deadline) {
    console.error(`${url} failed its check: ${found}`);
    process.exit(1);
  }
  console.log(`Waiting: ${found}`);
  await new Promise((resolve) => setTimeout(resolve, 10_000));
}
