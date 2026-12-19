# Loadbeam Simulator

Break your load balancer configuration before production does.

Pick a topology, a load balancer and a failure, then see who gets errors, for
how long, and which setting caused it. Everything runs in your browser: no
backend, no accounts and no tracking.

**Status:** in development. [SPEC.md](SPEC.md) describes v0.1.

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
2. Under **Account API tokens**, create a token with the **Edit Cloudflare
   Workers** permissions, limited to this account and the `loadbeam.io` zone.
3. In GitHub, create an environment called `production`, restricted to `main`.
   Add the secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` to it.
4. Add the repository variable `DEPLOY_ENABLED` with the value `true`. The next
   merge to `main` deploys, then checks that the live site serves that version.
5. When v0.1.0 is ready, add `RELEASES_ENABLED` with the value `true`.

To roll back, open the `sim-loadbeam` Worker in Cloudflare and redeploy an
earlier version.

</details>

## Found a wrong vendor default?

Please open an issue with a link to the vendor's documentation.

## Licence

[Apache-2.0](LICENSE). Product names belong to their owners. This project is not
affiliated with any vendor it simulates.
