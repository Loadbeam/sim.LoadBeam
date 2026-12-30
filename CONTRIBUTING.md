# Contributing

Thanks for helping. Bug reports, wrong vendor defaults and ideas are all
welcome.

## Before you write code

Open an issue first, so we agree on the change before you spend time on it.
[`SPEC.md`](SPEC.md) defines what the simulator does and what counts as done,
and a change outside it may not fit.

The exception is a wrong vendor default with a link to the vendor's
documentation: open a pull request straight away.

To report a security problem, follow [`SECURITY.md`](SECURITY.md) instead of
opening an issue.

## Set up

You need Node 24 (24.10 or later) and [pnpm](https://pnpm.io/installation).

```sh
pnpm install
pnpm exec playwright install chromium
pnpm preview
```

`pnpm preview` builds both sites and serves them with the production security
headers and redirects: the simulator at http://localhost:4173/app/, the site at
http://localhost:4174. `pnpm dev:site` and `pnpm dev:sim` give live reload but
no headers.

## While you work

- `pnpm check` runs lint, types and the unit tests.
- `pnpm verify` runs everything CI does apart from Lighthouse. Run it before
  you open the pull request.
- `pnpm format` fixes formatting.

A few rules the checks can't catch:

- **Results must not change by chance.** The engine is deterministic: no
  `Math.random`, `Date`, `performance` or `crypto`. If a change alters results,
  raise `ENGINE_VERSION`.
- **Vendor defaults need a source.** Each one has the documentation's URL, the
  date you checked it and whether it is documented or approximated.
- **No new runtime dependency** without agreeing it in the issue first.
- **Accessibility:** WCAG 2.2 AA, reduced motion respected, and a table for
  every chart. Check the page at 360 px wide in light and dark.
- **No inline scripts or `style` attributes** in HTML. The content security
  policy blocks them.

## Pull requests

- Title the pull request as a [Conventional Commit](https://www.conventionalcommits.org),
  such as `fix: keep the region count after a reset`. `feat` and `fix` cut a
  release, so use `docs`, `test`, `refactor`, `build` or `ci` when users see no
  change. A change to loadbeam.io alone (`apps/site`, `SPEC.md`, its diagrams
  or its browser tests) takes the `site` scope, such as `fix(site): ...`, and
  releases nothing. CI checks the title gets this right.
- Keep commit subjects lowercase and body lines under 100 characters.
- Say which part of `SPEC.md` the change meets, and list any change to the
  spec itself.

By contributing, you agree that your contribution is licensed under the
project's [licence](LICENSE).
