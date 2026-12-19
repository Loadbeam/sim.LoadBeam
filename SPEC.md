# sim.loadbeam.io: v0.1 specification

Status: approved 2026-12-19, revised the same day for AWS first and the new
interface. Vendor facts checked 2026-12-19.

## 1. What it is

A browser simulator that lets infrastructure engineers break a load balancer
configuration before production does. Pick a topology and a load balancer, break
something, then see who gets errors, for how long, and which setting caused it.

It starts with AWS, modelled properly, then grows to other vendors (section 11).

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
| Regional load balancers | AWS ALB, AWS NLB |
| Failures | Target crash, slow target, AZ loss, region loss, traffic spike, each with an optional end |
| Main view | A/B comparison |
| Output | Metrics, traffic flow, outage plot, cause timeline, share link, Markdown summary |

**Not in v0.1:** anything outside AWS, certificates, attacks, WAF, retries,
multi-cloud, hybrid, drag-and-drop topologies, Terraform export, cost estimates,
connection draining, saved accounts. Section 11 says when most of these arrive.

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
| ALB | Routing failover: `unhealthy_state_routing.minimum_healthy_targets` | count 1, percentage off |
| ALB | DNS failover: `dns_failover.minimum_healthy_targets` | count 1, percentage off |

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
8. **ALB routing failover.** When healthy targets fall below the threshold, a
   node sends traffic to all its targets, healthy or not. If count and
   percentage are both set, breaching either triggers it.
9. **ALB DNS failover.** When healthy targets in a zone fall below its own
   threshold, that zone's nodes leave DNS, and clients may keep the old address
   for up to 60 s. If every zone is unhealthy, traffic goes to all of them.
10. **Threshold scope and order.** With cross-zone on, thresholds count targets in
    all zones. With it off, they count each zone alone. The DNS threshold must be
    at least the routing threshold, so the UI rejects any other combination.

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
| Failure window | Every failure has a start and an optional end, so recovery is simulated too |
| Health probe | Occupies the same queue as real traffic, so overload can fail probes |
| Network | Fixed round-trip table between regions, plus small jitter |

Probes sharing the queue is deliberate: it lets overload cascade.

A request passes through an ordered list of stages, and traffic comes from a list
of client groups. v0.1 has only the stages and groups AWS needs. Section 11 adds
more of both, so neither list may be hard-coded.

### 4.3 Limits

Maximum 4 regions, 3 zones per region, 60 targets, 20 simulated minutes. The
engine rejects anything larger with a specific message.

### 4.4 Results

Per side: total and failed requests, error rate, p50 / p95 / p99, time to
detection, time to recovery, peak error rate, and load per target.

Every failed request has one reason: timed out, connection refused, or target
full. Results break failures down by reason.

For drawing, each side also reports, per time step, the traffic and failures on
every link in the topology and for every client and target row.

- **Time to detection:** from the failure to the first routing change it causes.
- **Time to recovery:** from the failure until the error rate stays under 1% for
  30 s. If it never does, the result reads "Did not recover".

### 4.5 Cause timeline

The engine emits a structured event for every decision that changes routing:
probe failed, target removed, target returned, record withdrawn, record restored,
routing failover entered, fail-open entered, capacity exceeded. Each names its target, the setting
responsible and its value. The UI writes sentences from these events and never
infers a cause on its own.

## 5. Interface

Agreed from a working prototype on 2026-12-19. Each side has three linked parts:

- **Topology.** Traffic flows from clients to targets. Ribbon width is requests
  per second, and colour is the outcome. Only components in the traffic path are
  drawn in it: Global Accelerator is, Route 53 is not, because it only answers
  lookups.
- **Outage plot.** One row per client or target, time from left to right, and
  failures in the failure colour.
- **Cause timeline.** Pointing at an event marks its moment on the plot and the
  settings responsible.

How it behaves:

1. **First visit** opens on a finished run, not an empty form: region loss,
   Route 53 (A) against Global Accelerator (B).
2. **A sits above B** on one shared time axis, so outages compare by eye.
3. **The headline states the finding**, such as "Global Accelerator recovers 88
   seconds sooner". It comes from the results, never from fixed text.
4. **Click to break.** Clicking a target, zone or region breaks or restores it on
   both sides. Slow targets, traffic spikes and the end of a failure have their
   own controls.
5. **Settings sit above the component they control**, use vendor names such as
   `UnhealthyThresholdCount`, and have a plain explanation and a docs link.
   Dragging a value reruns the simulation as it moves. A changed value shows its
   default struck through.
6. **A ghost of the previous run** stays as a faint outline after a change.
7. **One shared clock.** Play, pause and scrubbing move everything together.
8. **Failure reasons** are told apart by pattern and label, not colour alone.
9. **Copy as Markdown** gives the settings, results and timeline as text.

Failure is the only loud colour. There are no metric tiles, gauges, tours or
decorative animation. On phones, the topology comes first and settings last.

**Accessibility:** WCAG 2.2 AA, full keyboard use, no meaning carried by colour
alone, a table for every chart. Under reduced motion, nothing plays by itself.

### 5.1 Presets

| Preset | A | B | Shows |
|---|---|---|---|
| Lose a region | Route 53 | Global Accelerator | DNS caching delays recovery |
| The third region | 3 regions at 70% | 3 regions at 60% | Surviving regions can overload |
| Uneven zones | NLB, cross-zone off | NLB, cross-zone on | Small zones get overloaded |
| Most targets down | ALB, defaults | ALB, routing and DNS failover at 50% | Failing over to dead targets trades errors for spread |
| Region comes back | Route 53, TTL 60 s | Route 53, TTL 300 s | Caches slow the return as well |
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
| 8 | ALB, 6 of 10 targets refuse connections, routing and DNS failover at 50% | Routing failover entered; about 60% of requests fail |
| 9 | Same as 8, 4 of 10 targets | No routing failover; errors stop once targets are removed |
| 10 | ALB, a removed target recovers | Returns after five passing checks, 120 to 150 s later |
| 11 | ALB, every target unhealthy | Fail-open event; traffic reaches all targets |
| 12 | Malformed, oversized or out-of-range share link | Rejected safely with a specific message |
| 13 | Any scenario | Failures by reason add up to total failures; traffic into every stage equals traffic out |
| 14 | DNS failover threshold set below the routing threshold | Rejected with a message naming both settings |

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
2. **Engine:** simulation, four AWS profiles, acceptance tests 1 to 11, 13 and 14.
3. **Interface:** topology, outage plot, presets, timeline, share links, Markdown
   summary, test 12.
4. **Hardening:** performance, accessibility, security review, `v0.1.0`.

## 10. Decisions

| Decision | Outcome |
|---|---|
| Visibility and licence | Decided: public, Apache-2.0, so engineers can check and correct vendor rules |
| `loadbeam.io` DNS | Decided: managed by Cloudflare |
| First vendor | Decided: AWS only for v0.1. Envoy moves to v0.3 |

## 11. After v0.1

Each version keeps the rules in section 3: every behaviour has a source, or it is
labelled approximated. Contents may change; the order should not.

| Version | Adds | New to the engine |
|---|---|---|
| v0.2 | More AWS scenarios: expired certificates, attacks, AWS WAF, retries | A hostile client group, a filtering stage, repeat attempts |
| v0.3 | Other load balancers and clouds: Envoy, NGINX, HAProxy, Google Cloud, Azure, Cloudflare, then multi-cloud | Vendor profiles, several clouds in one topology |
| v0.4 | Edge and appliances: Akamai, Palo Alto NGFW, F5, AWS Gateway Load Balancer, then hybrid | Stateful inspection stages, appliance pairs, links to a data centre |

Appliance and edge vendors publish less about internal behaviour than the clouds
do, so more of v0.4 is likely to be approximated.

## Sources

- ALB health checks: https://docs.aws.amazon.com/elasticloadbalancing/latest/application/target-group-health-checks.html
- ALB attributes: https://docs.aws.amazon.com/elasticloadbalancing/latest/application/edit-target-group-attributes.html
- NLB health checks: https://docs.aws.amazon.com/elasticloadbalancing/latest/network/target-group-health-checks.html
- Route 53 health: https://docs.aws.amazon.com/Route53/latest/DeveloperGuide/dns-failover-determining-health-of-endpoints.html
- Route 53 thresholds: https://docs.aws.amazon.com/Route53/latest/APIReference/API_HealthCheckConfig.html
- DNS caching and TTL: https://docs.aws.amazon.com/prescriptive-guidance/latest/dynamodb-global-tables/route-53-request-routing.html
- Global Accelerator health: https://docs.aws.amazon.com/global-accelerator/latest/dg/about-endpoint-groups-health-check-options.html
- ALB target group health: https://docs.aws.amazon.com/elasticloadbalancing/latest/application/load-balancer-target-groups.html
