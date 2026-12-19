# sim.loadbeam.io: v0.1 specification

Status: approved 2026-12-19. Vendor facts checked 2026-12-19.

## 1. What it is

A browser simulator that lets infrastructure engineers break a load balancer
configuration before production does. Pick a topology, a load balancer and a
failure, then see who gets errors, for how long, and which setting caused it.

It runs entirely in the browser: no backend, no API calls, no accounts, no
tracking.

**It promises behaviour, not prediction.** It shows how a configuration reacts
and why. It does not forecast the exact latency of a real system, and the UI
says so.

### A successful v0.1

An engineer who has never seen the site can, within 60 seconds and without
reading docs:

1. Run a preset failure.
2. Compare two configurations under the same traffic and failure.
3. Name the setting that made the difference.
4. Send a colleague a link that reproduces the same result.

## 2. Scope

| Area | In v0.1 |
|---|---|
| Topologies | Single-AZ, multi-AZ, multi-region, global anycast |
| Global routing | Route 53, AWS Global Accelerator |
| Regional load balancers | AWS ALB, AWS NLB, Envoy |
| Failures | Target crash, slow target, AZ loss, region loss, traffic spike |
| Main view | A/B comparison |
| Output | Metrics, charts, per-target load, cause timeline, share link |

**Not in v0.1:** multi-cloud, hybrid, Google Cloud, Azure, Cloudflare, NGINX,
HAProxy, F5, drag-and-drop topologies, Terraform export, cost estimates,
connection draining, retries, Envoy zone-aware routing, saved accounts.

Regional topologies (single-AZ, multi-AZ) have no global layer. Multi-region
uses Route 53. Global anycast uses Global Accelerator.

## 3. Vendor behaviour

Every behaviour in the product carries one of two labels, shown in the UI:

- **Documented:** stated in vendor docs, with a link and a last-checked date.
- **Approximated:** our model of something the vendor does not fully document.

### 3.1 Defaults

| Product | Setting | Default |
|---|---|---|
| ALB | Check interval / timeout | 30 s / 5 s |
| ALB | Unhealthy / healthy threshold | 2 / 5 |
| ALB | Algorithm | Round robin |
| ALB | Cross-zone | On (can be overridden per target group) |
| NLB | Check interval / timeout | 30 s / 10 s (TCP) |
| NLB | Unhealthy / healthy threshold | 2 / 5 |
| NLB | Cross-zone | Off |
| Route 53 | Check interval / failure threshold | 30 s / 3 |
| Global Accelerator | Check interval / threshold | 30 s / 3, **unused in v0.1**, see 3.2 |
| Envoy | Panic threshold | 50% |
| Envoy | Outlier: consecutive 5xx | 5 |
| Envoy | Outlier: sweep interval / base ejection | 10 s / 30 s |
| Envoy | Outlier: max ejected | 10%, but always at least one host |

Envoy has no active health checks or outlier detection until they are
configured. The Envoy profile starts with outlier detection on and active
checks off, and the UI states that this is our choice, not an Envoy default.

The Route 53 TTL has no default. We start at 60 s, which AWS describes as
typical for failover.

### 3.2 Rules the engine must reproduce

1. **ALB and NLB fail open.** When every target is unhealthy in all enabled
   zones, traffic goes to all of them.
2. **NLB zones are isolated by default.** With cross-zone off, a node only uses
   targets in its own zone.
3. **NLB zones leave DNS** when they have no healthy target.
4. **Route 53 aggregates many checkers.** An endpoint is healthy while more than
   18% of checkers say so. Checkers are not synchronised.
5. **DNS answers are cached.** Clients keep using a failed endpoint until their
   copy expires. A configurable share of clients ignores the TTL (approximated).
6. **Global Accelerator uses the load balancer's health.** For ALB and NLB
   endpoints its own interval and threshold do not apply. An ALB is healthy
   while every target group has at least one healthy target. The UI must not
   offer accelerator check settings here, because changing them does nothing.
7. **Global Accelerator with no healthy endpoints** sends traffic to all
   endpoints in the group.
8. **Envoy panic mode.** Below the threshold, Envoy ignores health and uses all
   hosts.
9. **Envoy outlier ejection** lasts the base time multiplied by the number of
   times the host has been ejected.

### 3.3 To confirm before coding the rule

These are believed correct but not yet checked against a vendor page. Each needs
a source, or it ships labelled "approximated":

- Route 53 behaviour when every record is unhealthy.
- NLB flow hash inputs.
- How long Global Accelerator takes to move traffic after health changes.
- What happens to open connections when Global Accelerator changes endpoint.

## 4. Simulation engine

### 4.1 Approach

Seeded discrete-event simulation in plain TypeScript, with no UI or browser
dependencies. It runs in a Web Worker.

- **Deterministic.** The same scenario and seed give byte-identical results. No
  `Math.random`, no wall-clock time.
- **Fair comparison.** A and B receive the same arrivals, clients and failure
  times. Arrivals, service times and routing use separate random streams, so a
  routing change cannot alter the traffic.
- **Sampling.** Up to 300,000 requests per side are simulated individually.
  Above that, traffic and capacity scale down together and the UI shows the
  ratio.

### 4.2 Model

| Element | Model |
|---|---|
| Arrivals | Poisson, with a configurable rate per client region |
| Clients | A fixed population per region, each with its own DNS cache expiry |
| Target | Fixed concurrent slots plus a bounded queue |
| Service time | Log-normal, set by median and p99 |
| Crash | Connections fail immediately or hang until timeout, selectable |
| Slow target | Service time multiplied by a factor |
| AZ / region loss | All targets and load balancer nodes there stop responding |
| Health probe | Occupies the same queue as real traffic, so overload can fail probes |
| Network | Fixed round-trip table between regions, plus small jitter |

Probes sharing the queue is deliberate: it lets overload cascade.

### 4.3 Limits

Maximum 4 regions, 3 zones per region, 60 targets, 20 simulated minutes. The
engine rejects anything larger with a specific message.

### 4.4 Results

Per side: total and failed requests, error rate, p50 / p95 / p99, time to
detection, time to recovery, peak error rate, and load per target.

- **Time to detection:** from the failure to the first routing change it causes.
- **Time to recovery:** from the failure until the error rate stays under 1% for
  30 s. If it never does, the result reads "Did not recover".

### 4.5 Cause timeline

The engine emits a structured event for every decision that changes routing:
probe failed, target removed, record withdrawn, panic entered, fail-open
entered, host ejected, capacity exceeded. Each names its target, the setting
responsible and its value. The UI writes sentences from these events and never
infers a cause on its own.

## 5. Interface

1. **First visit** opens on a finished run, not an empty form: region loss,
   Route 53 (A) against Global Accelerator (B).
2. **A and B sit side by side**, with differing settings highlighted.
3. **One shared clock.** Scrubbing moves both topologies, charts and timelines
   together.
4. **Presets come first.** Detailed settings are one click away.
5. **Settings use vendor names**, such as `UnhealthyThresholdCount`, with a
   plain explanation and a docs link.

On phones, A and B stack and the metrics lead.

**Accessibility:** WCAG 2.2 AA, full keyboard use, no meaning carried by colour
alone, a table for every chart, reduced motion respected.

### 5.1 Presets

| Preset | A | B | Shows |
|---|---|---|---|
| Lose a region | Route 53 | Global Accelerator | DNS caching delays recovery |
| The third region | 3 regions at 70% | 3 regions at 60% | Surviving regions can overload |
| Uneven zones | NLB, cross-zone off | NLB, cross-zone on | Small zones get overloaded |
| Most hosts down | Envoy, panic 50% | Envoy, panic 0% | Panic mode trades errors for spread |
| One dead target | ALB, defaults | ALB, 5 s checks | Interval drives error time |
| One slow target | ALB, round robin | ALB, least outstanding | Algorithm choice under a slow host |

### 5.2 Share links

The scenario lives in the URL fragment as `#v1.<payload>`, so it is never sent
to the server. Links are untrusted input: maximum 4 KB, parsed against a strict
schema, range-checked, unknown fields rejected, never rendered as HTML. An
invalid link shows what is wrong and loads the default scenario.

Links record the engine version. When it differs, the UI says results may vary.

## 6. Acceptance tests

Defaults apply unless stated. These run in CI.

| # | Scenario | Expected |
|---|---|---|
| 1 | Same scenario and seed, twice | Identical output |
| 2 | Change only B's algorithm | A is unchanged; arrivals are identical |
| 3 | ALB, one target refuses connections | Removed 30 to 60 s after the crash |
| 4 | NLB, 2 targets in zone A and 8 in zone B, equal zone traffic | Zone A targets get 4x the load, within 5% |
| 5 | Same as 4, cross-zone on | All targets equal, within 5% |
| 6 | Route 53, region loss, TTL 60 s, all clients obey TTL | Withdrawn at 60 to 95 s (three checks plus timeout); no client uses it after 155 s |
| 7 | 3 equal regions at 70%, lose one | Survivors are offered 105% of capacity |
| 8 | Envoy, active checks on, 6 of 10 hosts down, panic 50% | Panic entered; about 60% of requests fail |
| 9 | Same as 8, 4 of 10 down | No panic; errors stop once hosts are marked down |
| 10 | Envoy, outlier detection only, 4 of 10 down, max 10% | No more than one host ejected at a time |
| 11 | ALB, every target unhealthy | Fail-open event; traffic reaches all targets |
| 12 | Malformed, oversized or out-of-range share link | Rejected safely with a specific message |

## 7. Engineering

| Concern | Decision |
|---|---|
| Stack | TypeScript (strict), React, Vite, Canvas charts |
| Runtime / packages | Node 24 LTS, pnpm with a frozen lockfile |
| Tests | Vitest for the engine, Playwright for the UI |
| Hosting | Cloudflare Workers Static Assets, no Worker script |
| Runtime dependencies | React only; anything more needs a written reason |

```
src/engine/     simulation, no imports from ui/
src/vendors/    one profile per product: defaults, sources, dates, labels
src/scenarios/  presets and share-link encoding
src/ui/         React interface
tests/          acceptance tests, numbered as in section 6
```

**Security:** content security policy of `default-src 'none'` with only our own
scripts, styles, images and worker allowed, and `connect-src 'none'`. No inline
scripts. Dependencies and GitHub Actions are pinned. Secret scanning runs in CI.

**Budgets, enforced in CI:** under 150 KB of gzipped JavaScript, Lighthouse
performance 95+, default scenario under 1 s on the CI runner, and no main-thread
task over 50 ms while simulating.

## 8. Release and deployment

1. Work happens on a branch, in Conventional Commits.
2. Mrudul reviews locally with `pnpm install` and `pnpm preview`.
3. Merging the pull request is the production approval.
4. GitHub Actions re-runs every check, then semantic-release tags the version
   and the same workflow deploys that exact build, adding only the version
   number.

A `v0.0.0` tag is seeded so the first feature release is `v0.1.0`. Tagging stays
switched off until phase 4 so that earlier phases do not use up version numbers;
until then, merges deploy without a tag. semantic-release stays on 25.x because
26 requires Node 26.

The Cloudflare token is stored only as a GitHub secret, scoped to this
deployment.

**Rollback:** redeploy the previous version from Cloudflare.

## 9. Phases

Each ends with a local review.

1. **Foundation:** Claude Code rules, CI, security headers, empty page live.
2. **Engine:** simulation, five vendor profiles, acceptance tests 1 to 11.
3. **Interface:** A/B view, presets, timeline, share links, test 12.
4. **Hardening:** performance, accessibility, security review, `v0.1.0`.

## 10. Decisions

| Decision | Outcome |
|---|---|
| Visibility and licence | Decided: public, Apache-2.0, so engineers can check and correct vendor rules |
| `loadbeam.io` DNS | Decided: managed by Cloudflare |

## Sources

- ALB health checks: https://docs.aws.amazon.com/elasticloadbalancing/latest/application/target-group-health-checks.html
- ALB attributes: https://docs.aws.amazon.com/elasticloadbalancing/latest/application/edit-target-group-attributes.html
- NLB health checks: https://docs.aws.amazon.com/elasticloadbalancing/latest/network/target-group-health-checks.html
- Route 53 health: https://docs.aws.amazon.com/Route53/latest/DeveloperGuide/dns-failover-determining-health-of-endpoints.html
- Route 53 thresholds: https://docs.aws.amazon.com/Route53/latest/APIReference/API_HealthCheckConfig.html
- DNS caching and TTL: https://docs.aws.amazon.com/prescriptive-guidance/latest/dynamodb-global-tables/route-53-request-routing.html
- Global Accelerator health: https://docs.aws.amazon.com/global-accelerator/latest/dg/about-endpoint-groups-health-check-options.html
- Envoy panic threshold: https://www.envoyproxy.io/docs/envoy/latest/intro/arch_overview/upstream/load_balancing/panic_threshold
- Envoy outlier detection: https://www.envoyproxy.io/docs/envoy/latest/api-v3/config/cluster/v3/outlier_detection.proto
