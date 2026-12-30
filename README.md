<h1 align="center">
  <a href="https://loadbeam.io/">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="apps/site/public/brand/loadbeam-dark.svg">
      <img src="apps/site/public/brand/loadbeam-light.svg" width="320" alt="Loadbeam">
    </picture>
  </a>
</h1>

<p align="center"><strong>Break it here, not in production.</strong></p>

<p align="center">
  <a href="https://github.com/Loadbeam/sim.LoadBeam/actions/workflows/ci.yml?query=branch%3Amain"><img src="https://github.com/Loadbeam/sim.LoadBeam/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI status on main"></a>
  <a href="https://github.com/Loadbeam/sim.LoadBeam/actions/workflows/security.yml?query=branch%3Amain"><img src="https://github.com/Loadbeam/sim.LoadBeam/actions/workflows/security.yml/badge.svg?branch=main" alt="Security scans on main: CodeQL, zizmor and dependency review"></a>
  <a href="https://github.com/Loadbeam/sim.LoadBeam/actions/workflows/prices.yml"><img src="https://github.com/Loadbeam/sim.LoadBeam/actions/workflows/prices.yml/badge.svg" alt="Monthly AWS price update status"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/licence-FSL--1.1--ALv2-4c66c9" alt="Licence: FSL-1.1-ALv2"></a>
  <a href="https://sim.loadbeam.io/app/"><img src="https://img.shields.io/badge/try_it-sim.loadbeam.io-e0284f" alt="Try it at sim.loadbeam.io"></a>
</p>

A source-available outage simulator for your whole infrastructure stack. Kill a
region, watch the failover, find the bottleneck, and see what the fix costs. It starts with the
network layer (DNS and load balancers), then adds compute and storage.
Everything runs in your browser: no backend, no accounts and no tracking.

**Try it:** https://sim.loadbeam.io/app/

**Status:** in development. The network layer on AWS works today.
[SPEC.md](SPEC.md) describes what Loadbeam does today, how the engine works and
the roadmap. It is published at
https://loadbeam.io/docs/.

The simulator shows how a configuration behaves and why. It does not predict the
exact latency of a real system.

## Run it locally

You need Node 24 (24.10 or later) and [pnpm](https://pnpm.io/installation).

```sh
pnpm install
pnpm preview
```

Then open http://localhost:4173/app/ for the simulator and http://localhost:4174
for the site. `pnpm preview` serves the production builds with the production
security headers and redirects. For live reload while editing, use
`pnpm dev:site` or `pnpm dev:sim`.

To run the browser tests, first run `pnpm exec playwright install chromium`.
Then `pnpm verify` runs every check CI does, apart from Lighthouse.

## Releases

Merging to `main` runs every check again and deploys. Versions come from
[Conventional Commits](https://www.conventionalcommits.org): `fix` is a patch,
`feat` is a minor version, and a breaking change is a major one.

## Found a wrong vendor default?

Please [report it](https://github.com/Loadbeam/sim.LoadBeam/issues/new?template=vendor-default.yml)
with a link to the vendor's documentation.

## Contributing

See [`CONTRIBUTING.md`](CONTRIBUTING.md). To report a security problem, follow
[`SECURITY.md`](SECURITY.md). Everyone taking part follows the
[code of conduct](CODE_OF_CONDUCT.md).

## Licence

[Functional Source License, version 1.1, Apache 2.0 future licence](LICENSE)
(FSL-1.1-ALv2). In plain words:

- **You can** read, run and change it, use it at work to test your own systems,
  teach with it, and share it with the licence attached.
- **You cannot** sell it, or offer it or something substantially similar as a
  commercial product or service.
- **Two years after each release**, that release is also yours under Apache 2.0,
  with no such limit.

Releases up to and including the last one published before this change stay
under Apache 2.0. The licence text decides; this summary is only a guide.

Product names belong to their owners. This project is not affiliated with any
vendor it simulates.
