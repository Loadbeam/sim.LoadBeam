# Security policy

## Report a vulnerability

Please report it privately, not in a public issue:
[open a private report](https://github.com/mrkandoth/sim.loadbeam/security/advisories/new)
on GitHub. Only the maintainer can see it, and you can follow the fix there.

Include the steps to reproduce it, what an attacker gains, and the browser you
used. A share link that shows the problem is the most useful report.

## What counts

The simulator is a static site with no backend, no accounts and no stored
data. Reports that matter most:

- A share link that runs script, shows its own HTML or breaks the page for the
  person who opens it.
- A way past the content security policy in `public/_headers`.
- A problem in the GitHub Actions workflows, such as running untrusted code
  with secrets or write access.
- A dependency that puts the build or the deployed site at risk.

Out of scope: denial of service against Cloudflare, findings from automated
scanners without a working example, and missing headers that don't lead to an
attack.

## Supported versions

Only the version live at [sim.loadbeam.io](https://sim.loadbeam.io) gets fixes.
