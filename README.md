<p align="center">
  <a href="https://sim.loadbeam.io/">
    <img src="public/favicon.svg" width="96" height="96" alt="Loadbeam logo: a ring in blue, gold and red">
  </a>
</p>

<h1 align="center">Loadbeam</h1>

<p align="center"><strong>Break it here, not in production.</strong></p>

<p align="center">
  <a href="https://github.com/mrkandoth/sim.loadbeam/actions/workflows/ci.yml?query=branch%3Amain"><img src="https://github.com/mrkandoth/sim.loadbeam/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI status on main"></a>
  <a href="https://github.com/mrkandoth/sim.loadbeam/actions/workflows/prices.yml"><img src="https://github.com/mrkandoth/sim.loadbeam/actions/workflows/prices.yml/badge.svg" alt="Monthly AWS price update status"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/mrkandoth/sim.loadbeam?color=4c66c9" alt="Licence: Apache 2.0"></a>
  <a href="https://sim.loadbeam.io/app/"><img src="https://img.shields.io/badge/try_it-sim.loadbeam.io-e0284f" alt="Try it at sim.loadbeam.io"></a>
</p>

An open-source outage simulator for your whole infrastructure stack. Kill a
region, watch the failover, find the bottleneck, and see what the fix costs. It starts with the
network layer (DNS and load balancers), then adds compute and storage.
Everything runs in your browser: no backend, no accounts and no tracking.

**Try it:** https://sim.loadbeam.io/app/

**Status:** in development. The network layer on AWS works today.
[SPEC.md](SPEC.md) describes v0.1 and is published at
https://sim.loadbeam.io/docs/.

The simulator shows how a configuration behaves and why. It does not predict the
exact latency of a real system.

## Run it locally

You need Node 24 (24.10 or later) and [pnpm](https://pnpm.io/installation).

```sh
pnpm install
pnpm preview
```

Then open http://localhost:4173. `pnpm preview` serves the production build with
the production security headers. For live reload while editing, use `pnpm dev`.

To run the browser tests, first run `pnpm exec playwright install chromium`.
Then `pnpm verify` runs every check CI does, apart from Lighthouse.

## Releases

Merging to `main` runs every check again and deploys. Versions come from
[Conventional Commits](https://www.conventionalcommits.org): `fix` is a patch,
`feat` is a minor version, and a breaking change is a major one.

<details>
<summary>One-time deployment setup</summary>

1. In Cloudflare, `loadbeam.io` must be an active zone. The first deploy creates
   the `sim` record and its certificate.
2. In **Workers & Pages**, create an empty Worker named `sim-loadbeam`. Wrangler
   cannot make the first one with a limited token: Cloudflare answers "No access"
   for a Worker that does not exist.
3. Under **Account API tokens**, create a token with two policies: Workers
   **Editor** on the entire account, and **Workers Routes** write on the
   `loadbeam.io` zone. "No access to the specified service" during a deploy means
   the first policy is missing, read-only or limited to one Worker.
4. In GitHub, create an environment called `production`, restricted to `main`.
   Add the secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` to it.
5. Add the repository variable `DEPLOY_ENABLED` with the value `true`. The next
   merge to `main` deploys, then checks that the live site serves that version.
6. When v0.1.0 is ready, add `RELEASES_ENABLED` with the value `true`.

To roll back, open the `sim-loadbeam` Worker in Cloudflare and redeploy an
earlier version.

</details>

## Found a wrong vendor default?

Please open an issue with a link to the vendor's documentation.

## Licence

[Apache-2.0](LICENSE). Product names belong to their owners. This project is not
affiliated with any vendor it simulates.
