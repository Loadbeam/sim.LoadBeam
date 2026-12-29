# Loadbeam

Infrastructure outage simulator: the site and docs at loadbeam.io, the
simulator at sim.loadbeam.io, both built from this repository. v0.1 covers the
network layer (DNS and load balancers); compute and storage come later. Static
files only: no backend, no API calls.
`SPEC.md` defines scope and what counts as done. Read the relevant section
before starting work. If the code needs to differ from it, ask first.

## Commands

- `pnpm check`: lint, types and unit tests. Run while working.
- `pnpm verify`: everything CI runs except Lighthouse. Run before a commit.
- `pnpm format`: fix formatting.
- `pnpm preview`: build both sites and serve them at http://localhost:4173
  with the production headers. `pnpm preview:site` serves the site alone at
  http://localhost:4174, as loadbeam.io does. `pnpm dev:site` and
  `pnpm dev:sim` do not apply the headers, so check security changes here.

## Conventions

- Simplest code that meets the spec. No speculative options or abstractions.
- Comments explain why, not what.
- A new runtime dependency needs the user's approval and a written reason.
- Conventional Commits. `feat` bumps the minor version and `fix` the patch, so
  use `build`, `ci`, `docs`, `refactor` or `test` when users see no change.
- Work on a branch and open a pull request with a Conventional Commit title.
  Never push to `main`. The user reviews locally and merges, and merging deploys
  to production.

## Gotchas

- `connect-src 'none'` blocks every request from the page, including our own
  files. Import data at build time.
- `node_modules` is platform specific. Do not share one between Windows and
  WSL or Linux.
