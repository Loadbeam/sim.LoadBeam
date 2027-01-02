# Loadbeam: specification

Status: approved 2026-12-19, revised 2026-12-25 for what Loadbeam does today
and the roadmap, and 2026-12-29 for the split into two sites. Vendor facts checked 2026-12-19. This is the working
specification, and every vendor rule needs a source. Spot a mistake?
[Suggest an edit](https://github.com/Loadbeam/sim.LoadBeam/edit/main/SPEC.md).

## 1. What it is

A browser simulator for infrastructure architects and engineers, to see how a
stack fails before production shows them. They describe the stack they run now and
the one they are considering, set a goal for recovery and monthly cost, and run the
same failures against both: crashed or slow targets, lost zones and regions, a
traffic surge, an expired certificate. Then they tune until the proposed stack
meets the goal, or learn that it cannot, and leave with a report and the Terraform
for the stack that passed.

Architects use it to compare designs, and what each costs, before anything is
built. Engineers use it to check a change to health checks, failover, regions or
scaling before it ships.

**The goal is the whole infrastructure stack.** An outage rarely stays in one
layer: traffic that survives a failover can overload the compute behind it, and
then the database behind that. Loadbeam will follow a failure through every layer
and show where the bottleneck is. The layers are
network, compute and storage, built in that order because traffic arrives through
the network.

Today Loadbeam covers the network layer on AWS, modelled properly: Route 53,
Global Accelerator, ALB, NLB, certificates and EC2 Auto Scaling. The roadmap in
section 12 covers the rest.

It runs entirely in the browser: no backend, no API calls, no accounts, no
tracking. It lives at two addresses: `loadbeam.io` introduces it and holds this
guide, and the simulator runs at `sim.loadbeam.io`.

**It promises behaviour, not prediction.** It shows how a configuration reacts
and why. It does not forecast the exact latency of a real system, and the UI
says so.

### What success looks like

An engineer who has never seen the site can, without reading docs:

1. Run the example in the simulator and see a failure play within 60 seconds.
2. Describe their own stack in about two minutes.
3. Turn a missed goal into a met one, and name the setting that did it.
4. Leave with a list of changes, and a link that reproduces the result.

## 2. Scope

| Area | Today |
|---|---|
| Topologies | Single-AZ, multi-AZ, multi-region, global anycast |
| Global routing | Route 53, AWS Global Accelerator |
| Regional load balancers | AWS ALB, AWS NLB |
| Auto scaling | An EC2 Auto Scaling group per region, with target tracking on average CPU, off by default in the simulator and on in the stack `loadbeam init` writes |
| Failures | Targets crash, targets slow down, zones are lost, regions are lost (each with a count, from one up to all the larger stack has), traffic doubles, an imported certificate expires. Lost regions start with each stack's main one; any other region is lost in Custom |
| Regions | Any of the 34 commercial AWS regions, 1 to 4 per stack, each with its own number of zones up to what AWS has there. The first is the main region. Route 53 failover routing only with exactly two; latency routing and Global Accelerator with two to four |
| Main view | One-screen cockpit comparing two stacks, Current and Proposed |
| Export | The Proposed stack, as tuned, as one Terraform file for the AWS provider |
| Cost | Monthly AWS cost of each stack, what each change adds, and a link to the AWS Pricing Calculator |
| Output | Metrics, traffic flow, outage plot, cause timeline, share link, downloadable HTML report, Terraform file |

**Not yet:** compute and storage behaviour beyond that one Auto Scaling group, anything outside AWS, security groups, attacks, WAF, retries,
multi-cloud, hybrid, drag-and-drop topologies, Terraform import, exporting Current,
discounts and savings plans, deregistration delay, saved accounts. The roadmap in section 12 says when most of these arrive.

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
| Global Accelerator | Check interval / threshold | 30 s / 3, **not used yet**, see 3.2 |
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
7. **Global Accelerator fails over to the nearest healthy region.** It tries the
   three nearest. If none is healthy, traffic goes to the nearest one. Once a
   region is healthy again, traffic returns after about 30 s.
8. **ALB routing failover.** When healthy targets fall below the threshold, a
   node sends traffic to all its targets, healthy or not. If count and
   percentage are both set, breaching either triggers it.
9. **ALB DNS failover.** When healthy targets in a zone fall below its own
   threshold, that zone's nodes leave DNS, and clients may keep the old address
   for up to 60 s. If every zone is unhealthy, traffic goes to all of them.
10. **Threshold scope and order.** With cross-zone on, thresholds count targets in
    all zones. With it off, they count each zone alone. The DNS threshold must be
    at least the routing threshold, so the UI rejects any other combination.

11. **Certificates ACM issued renew themselves** while they are in use and their DNS
    validation record is in place. We assume both. Imported ones do not renew, so
    only an imported certificate can expire here.
12. **ALB nodes judge targets alone, NLB nodes together.** Each ALB node checks
    every target itself, so nodes can disagree for a while. NLB nodes reach a
    consensus.
13. **Route 53 with no healthy record** answers as if all were healthy. Failover
    routing returns the primary.
14. **An expired certificate does not trigger failover.** Clients refuse to
    connect, but Route 53 HTTPS checks do not validate certificates. Target
    health is unaffected, so Global Accelerator does not move traffic either.
15. **No DNS failover behind Global Accelerator.** Clients reach its static
    anycast addresses, and it never looks up the load balancer's name, so the
    load balancer's DNS plays no part. AWS says not to set a DNS failover
    threshold there, so the setting is not offered and the export leaves it out.
    Global Accelerator picks a region and its load balancer by endpoint health.
    The load balancer then spreads the traffic across its zones that are not lost
    or shifted away. AWS does not describe that spread behind Global Accelerator,
    so it is approximated.

### 3.3 Rules AWS does not time

Checked against AWS's pages on 2026-12-23. AWS describes these but gives no
timing, so they ship labelled "approximated" with the page that comes closest:

- How long Global Accelerator takes to notice an unhealthy load balancer. AWS
  says it uses the load balancer's own view of its targets, but not how soon.
- How long a load balancer node in a lost zone stays in DNS. We assume 30 s. AWS
  says Route 53 checks every node and removes a dead one, and that clients cache
  the address for 60 s, but not how fast the removal is.

Settled: routing failover and DNS failover can each be off on their own. When
both are set, AWS requires DNS failover to be at least routing failover, which
the engine enforces.

### 3.4 Prices

Cost decides designs, so both stacks always show theirs.

**Source.** The AWS Pricing Calculator cannot run inside Loadbeam. Its API needs
the user's AWS credentials, and the page makes no API calls. Loadbeam uses AWS's
public price list files instead, which need no login:

- A script downloads the files and writes the few prices we need, per region, to
  one file in the repository with the date. Prices are built into the page.
- A scheduled workflow runs the script monthly and opens a pull request when a
  price changes, so a person reviews every change.
- The interface shows the date of the prices and links to the AWS Pricing
  Calculator, where users can apply their own discounts. AWS says its service
  pricing pages win if they differ from the files.

**Model.** A month is 730 hours at normal traffic, not peak.

| Part | Counted |
|---|---|
| Targets | On-demand Linux hours for the chosen instance type |
| ALB, NLB | Hourly fee, plus capacity units from the largest dimension |
| Global Accelerator | Hourly fee, plus the data transfer premium by client location |
| Route 53 | Hosted zone, health checks after the 50 free ones, their paid options, and queries not answered free as aliases |
| Data out | Internet transfer by tier, after the free allowance |

**Not counted, and said so next to the total:** storage, NAT, cross-zone traffic,
public IPv4 addresses, taxes and discounts. Compute and storage services bring
their own prices in the Compute and Storage stages.

Estimates are for comparing designs, not for budgeting.

## 4. Simulation engine

### 4.1 Approach

Seeded discrete-event simulation in plain TypeScript, with no UI or browser
dependencies. It runs in a Web Worker.

- **Deterministic.** The same scenario and seed give byte-identical results. No
  `Math.random`, no wall-clock time.
- **Fair comparison.** A and B receive the same arrivals, clients and failure
  times. Arrivals, service times and routing use separate random streams, so a
  routing change cannot alter the traffic.
- **Sampling.** Up to 600,000 requests per side are simulated individually.
  Above that, traffic and capacity scale down together and the UI shows the
  ratio.

### 4.2 Architecture

How Loadbeam reaches its visitors, then how its parts fit together inside.
Nothing leaves the browser.

#### How Loadbeam reaches you

Two static sites from one repository: `loadbeam.io` for the landing page, the
command line page and these docs, and `sim.loadbeam.io` for the simulator.
GitHub checks every change and deploys it when it is merged, Cloudflare serves
the files over HTTPS, and the simulator runs in the visitor's browser. Nothing
else is involved.

![How Loadbeam reaches you](docs/diagrams/hosting.svg)

- **Build and deploy.** Every change is a pull request that CI checks (section
  8). Merging deploys each site whose files changed, and tags a release when
  the engine, the simulator or the command line changed (section 9).
  AWS prices arrive the same way, as a monthly pull request.
- **Cloudflare.** DNS for `loadbeam.io`, TLS at the edge with HSTS, and Workers
  Static Assets: static files with no server code, one Worker for each site. Every response carries the
  security headers in section 8.
- **The browser.** Runs every simulation. Stacks live in the link after `#`,
  which browsers never send to a server. Only the theme, the tour and the panel
  layout are kept, in local storage. The report and the Terraform file are made
  on the device.
- **What isn't there.** No backend, API, database, accounts, analytics,
  third-party scripts or cookies set by Loadbeam. `connect-src 'none'` stops the
  page from sending any request.

#### How Loadbeam runs

Three parts pass only plain data to each other: the
interface on the main thread, a pool of Web Workers, and the engine inside each
worker.

![How Loadbeam runs](docs/diagrams/runs.svg)

- **Interface** (`apps/sim/src/`, `packages/cockpit/src/`,
  `packages/engine/src/scenarios/`). Turns what the visitor sets into a
  `Stack` and a `Scenario`, sends one job per failure and stack, and draws the
  results. It never simulates, so nothing on the main thread takes over 50 ms.
- **Worker pool** (`apps/sim/src/pool.ts`). Up to four workers, one fewer than the
  device's cores. Dragging, Run and fix searches each have their own lane, and a
  newer batch replaces an older one in its lane, so results never arrive out of
  order.
- **Engine** (`packages/engine/src/engine/`). One function, `simulate(scenario, stack)`, with no
  imports from the interface. It checks the input against the limits, builds the
  regions, then runs a single loop until the run ends.

#### One run inside the engine

![One run inside the engine](docs/diagrams/one-run.svg)

- **Two sources of time.** Arrivals come from `traffic.ts`; everything else that
  happens at a set time waits in the agenda (`agenda.ts`). The loop takes
  whichever is due first, so time jumps from one event to the next instead of
  ticking.
- **Separate random streams** (`random.ts`) for arrivals, service times, routing,
  the network, DNS caches, losses and each region's checks, so a change in one
  place cannot move the others.
- **Health checks share the target's queue** with real traffic, which is how
  overload turns into failed checks and a cascade.
- **Explanations come from the engine.** Every timeline event names the setting
  that caused it, and the interface only shows those; it never guesses a cause.
- **The goal is judged outside the run.** `goal.ts` compares a result with the
  goal, so changing the goal reruns no simulation, only the search for a fix.
- **`ENGINE_VERSION`** (`version.ts`) goes up whenever results change, and share
  links and reports record it.

#### The engine as the roadmap grows

As the roadmap adds layers, the request path gets more stages and nothing else
changes shape. Compute turns the target into a service that scales; Storage adds a
database stage behind it that each target calls, with connection pools, timeouts
and retries; the edge adds filtering stages in front of the load balancer; attacks
add a hostile client group. The bottleneck is the first stage that fills up, and
the timeline says which one.

![The engine as the roadmap grows](docs/diagrams/roadmap.svg)

### 4.3 Model

Each part of a stack and its traffic, and how the engine models it.

| Element | Model |
|---|---|
| Customers | One normal traffic total, split by country: Worldwide, in proportion to each country's internet users (DataReportal, Digital 2025), or the visitor's own percentages, spread in proportion when they do not add up to 100. A fresh page opens on Worldwide; Your own split starts from United States (East) 50, United States (West) 25 and Germany 25. 59 entries: countries, with the United States, Canada, India and Australia split into parts. China and Russia are left out |
| Client groups | One per country, at its biggest city. Above 12, groups that Global Accelerator prices the same and that are within 1,500 km merge, moving the least traffic the least distance first, and sit at their traffic-weighted centre. Farther ones merge only to stay within the engine's 20. A group under 0.1 requests a second joins its nearest. Shares that are all 0 count as equal |
| Arrivals | Poisson, with a rate per client group |
| Clients | A fixed population per group, each with its own DNS cache expiry |
| Target | Fixed concurrent slots plus a bounded queue |
| Instance type | M, C and R types of the two latest Graviton, Intel and AMD generations, where every region of the stack offers them. Choosing another one scales requests per second per target with its vCPUs, and leaves the time per request alone. This assumes that the CPU is the limit. The number can still be set by hand |
| Service time | Log-normal, set by median and p99 |
| Crash | Connections fail immediately or hang until timeout, selectable |
| Slow target | Service time multiplied by a factor |
| Drained target | Gets nothing new and finishes what it has. Put back, it needs one passed health check |
| Stopped target | Connections to it time out, until it is started and healthy again. The load balancer finds out from its health checks |
| AZ / region loss | All targets and load balancer nodes there stop responding |
| Partial zone outage | Every other target in the zone stops responding. Its load balancer node stays up |
| Network impairment | 15% of requests and health checks to, from or through the zone get no answer, and the rest take 200 ms longer. Nothing goes down, so health checks mostly pass |
| No capacity | A target that was shut down cannot start in that zone. With auto scaling, no new one can either |
| Auto scaling | One group per region. Targets per zone is its minimum and its start. After three minutes in a row above the CPU target, it raises the desired capacity to the current one times CPU over the target, up to its maximum. It launches in the zone with the fewest, skipping zones it cannot start in. A new target joins after its boot time and serves once it passes one health check. It never scales in, because that takes fifteen minutes below the target. EC2 health checks replace targets that stop running; ELB checks also replace those the load balancer finds unhealthy, after a 300 s grace period |
| CPU | The share of a target's slots in use over a minute. A new target counts once the load balancer first uses it. One that is off, hung or out of reach sends nothing; one whose process died still reports its near-idle CPU, so CPU tracking can miss it |
| Zonal shift | The load balancer's address in the zone leaves DNS at once. With cross-zone on, its targets get nothing new. One zone per region at a time, and only if the region has another |
| Failure window | Every failure has a start and an optional end, so recovery is simulated too |
| Health probe | Occupies the same queue as real traffic, so overload can fail probes |
| Network | Fixed round-trip table between regions, plus small jitter |

Probes sharing the queue is deliberate: it lets overload cascade.

**Run length.** Each run lasts ten minutes after the failure, plus one minute of
normal traffic before it. Auto scaling needs about six of those minutes to add a
target that serves.

A request passes through an ordered list of stages, and traffic comes from a list
of client groups. Today there are only the stages and groups AWS needs. The roadmap
adds more of both, so neither list may be hard-coded.

### 4.4 Speed

Run must not keep anyone waiting, and one change means up to 12 runs: six
failures on two stacks. So they start as soon as something changes, and stay
hidden until Run is pressed (section 5).

- **While dragging,** only the selected failure on the changed stack reruns, with
  fewer sampled requests. Before the first run, the diagram follows within 100 ms.
- **On release,** every ticked failure reruns at full size, selected one first. The
  results of all six are ready within 4 s on the CI runner.
- **A newer change cancels older work.** Results never arrive out of order.
- The unchanged stack is never rerun.

### 4.5 Limits

Maximum 4 regions, 6 zones per region, 60 targets, 20 client groups, 20 simulated
minutes. In the interface each region uses at most as many zones as AWS lists for
it. The engine rejects anything larger with a specific message.

**Counts.** Four failures take a count, from 1 up to all that the larger stack
has: targets that crash, targets that slow down, zones and regions to lose. Both
stacks get the same count. Targets go main region first, one from each zone in
turn, so a few spread across zones before they empty one. Zones go in order, the
main region's first, then the next region's. Regions go in the stack's order.
A count larger than a stack breaks all it has, and a sentence under the failure
says so, before the run and in the report: "Current has 1 region: it loses it, a
full outage." Losing every zone or region is allowed. A different number in each
stack is what Custom is for. Custom started from a crash or a slowdown keeps the
count it had then. The counts are part of the plan and the share link, and come
down when a stack shrinks below them. On a stack of groups (below), a count of
targets rounds to whole groups, at least one.

**Lose 1 region.** Each stack loses its own main region. To lose another one,
the visitor clicks it in Custom. Links from when another region could be chosen
open with the main region, and say that their results may differ.

**Large fleets.** The interface accepts up to 10,000 targets in a stack,
counting what auto scaling may add. When a stack has more than fits in 60, each
simulated target stands for a group of identical ones, with their combined
capacity, as sampling does for traffic. Counts, costs and events show real
targets, and the stack says how big its groups are. A failure of one target
then hits one group, and auto scaling launches whole groups. A grouped stack is
not offered fixes that change its size, which it can only make in groups.

### 4.6 Results

Per side: total and failed requests, error rate, p50 / p95 / p99, time to
detection, time to recovery, peak error rate, and load per target.

Every failed request has one reason: timed out, connection refused, target full, or
certificate rejected. Results break failures down by reason.

A failure **meets the goal** when recovery time is within the user's limit. One
that cannot happen to a stack counts as met, and says why. The share of a month's
error budget used comes from failed requests, normal traffic and the availability
target. When a stack does not recover, the result is the time until the budget
runs out.

For drawing, each side also reports, per time step, the traffic and failures on
every link in the topology and for every client and target row.

- **Time to detection:** from the failure to the first routing change it causes.
- **Time to recovery:** from the failure until the error rate stays under 1% for the
  rest of the run, which must be at least 30 s. A calm spell before a relapse does
  not count. If it never does, the result reads "Did not recover".

### 4.7 Cause timeline

The engine emits a structured event for every decision that changes routing:
probe failed, target removed, target returned, record withdrawn, record restored,
routing failover entered, fail-open entered, endpoint unhealthy, endpoint healthy,
capacity exceeded, target deregistered, target registered. Each names its target, the setting responsible and its value. The UI writes sentences from these events and never
infers a cause on its own.

## 5. Interface

Four pages on two sites. `loadbeam.io` serves `/`, `/docs/` and `/cli/`, which
have Docs, CLI, Collaborate, GitHub and the simulator in their header, and no
version in their footer. `sim.loadbeam.io` serves the simulator at `/app/`, and
its `/` opens the simulator. The simulator shows the release beside its logo,
and the logo links to `loadbeam.io`. The theme follows the system until the
visitor uses the switch:

- `/` introduces the project and invites collaborators. On a wide screen its
  first screen holds the headline and a recording of the cockpit on a loop, with a pause control:
  `tests/fixtures/hero-stack.yaml` loses a region, with auto scaling on and the
  Events tab showing Proposed. The captions are the run's own events and
  verdict, and a test keeps them so. Without motion it shows the run's last
  frame, and a text says what the recording shows. `apps/site/scripts/record-hero.mjs`
  records it again. Behind the hero is a dotted globe, as an illustration and
  not a simulation run: cities send traffic to their nearest AWS region, the
  main undersea cables carry traffic, and on a fixed schedule a region goes
  down or a cable is cut and its traffic fails over. It turns eastward, once
  in ten minutes, and a visitor can drag it but not zoom it. The cockpit's
  Pause also stops the globe, and without motion it rests. Its coastlines are
  Natural Earth's, made into `apps/site/src/globe/land.ts` by
  `apps/site/scripts/land-mask.mjs`.
  Further down it may use motion to explain an idea, with a
  pause control. Those numbers are arithmetic on documented settings, and it
  says plainly what is not built yet. It links to GitHub
  issues for corrections, GitHub Discussions for ideas, and Loadbeam on
  LinkedIn and X.
- `/docs/` is this specification, generated from `SPEC.md` at build time. Each
  example to paste has an icon button that copies it, as the cockpit's
  snippets have; sample output has none. YAML, shell, JSON and Groovy examples
  are coloured at build time, here and on `/cli/`, in colours that keep 4.5:1
  contrast in both themes. The page ships no highlighter.
- `/cli/` introduces the command line (section 6). On a wide screen its first
  screen holds the headline and a terminal that plays a run on a loop, in
  front of the same globe as `/`, with a pause control that stops both: it misses the goal, one line of `stack.yaml`
  changes, and the next run meets it. Its lines are the command's own output,
  abridged, and a test keeps them so. Without motion it shows the whole run at
  once, and a text says what it shows. The rest shows how it fits a pipeline, and links to the
  guide and to npm. Its required check is a pull request's Resilience job, as
  GitHub Actions shows it, in two commits the visitor picks: the Terraform
  drifts from the approved `stack.yaml` and the check stops with exit code 3,
  then it follows `stack.yaml` again and the stack meets its goal. The job plays
  once when it comes into view, in under five seconds; without motion it shows
  finished. Its lines and job summary are the command's own output for the
  failover Terraform fixture, changed as each commit changes it, and a test
  keeps them so. Its source is
  `cli.html`.
- `/blog/` shows the newest post large, with its cover, and the next three
  beside it, then the rest. Each topic has its own page at
  `/blog/topic/<topic>/`, and `/blog/<post>/` is one post. Each post is
  Markdown in `apps/site/blog/posts`, beside a stack file that is Current in
  the simulator; its front matter gives the `--set` values that make Proposed,
  its topic, and its cover. The build runs both stacks with the engine, so
  every number a post quotes, every table of runs and every chart it shows is
  the simulator's own, and a link opens both stacks in the simulator. A chart
  also shows its numbers as a table.
  - **Covers** are SVG, 1200 × 630, drawn for each post in the site's colours:
    its main number or idea in large type beside a small picture of the failure.
    For each new post, a few drawn options are offered and the author picks one.
    A cover holds shapes and text only, and goes into the page so it uses the
    page's fonts. `apps/site/scripts/cover-png.mjs` renders it to the PNG that
    links to the post show, and the build stops if one is missing.
  - **Authors** are listed in `apps/site/blog/authors.yaml`, with a photo, a
    one-line bio and links. A post names its author, shows their photo and name
    under the title, and ends with "Written by".
  - **For search engines and sharing**, each post has a description, a
    canonical address, article data, its cover as the preview image, and
    buttons to share it on LinkedIn or X or copy its link. The blog, its topics
    and its posts are in the sitemap, and the posts in the RSS feed at
    `/blog/feed.xml`. Posts may be shared elsewhere, always with a link back, so
    that `loadbeam.io` stays the original.
- `sim.loadbeam.io/app/` is the simulator, described below. Share links point
  to it.

The simulator was agreed from a working prototype on 2026-12-19, kept as
`apps/sim/prototype/cockpit.html`. It shows layout and behaviour only. Its model is
simplified, and none of its code is reused without tests.

Everything happens on one screen that never scrolls as a page:

| Area | Holds |
|---|---|
| Top | The goal, a ? that starts the tour, Focus, and Finish. Focus is its icon alone, four corners as big as the ?. Finish looks like Run, and stays disabled until a run has finished. No headline: the panels show the result |
| Left | Customers and traffic, then Current and Proposed side by side |
| Centre | Live topology for Current above Proposed, with the settings that matter |
| Right | Every failure with a box to tick, then a pass or miss for each stack, a fix to try and its cost, and both monthly bills by part. The bills stay in view while the failures scroll |
| Bottom | Run, pause, speed and clock; beside them, tabs: Status (the timeline of both outages and the result line), Events, Attempts, Numbers and Table, each with the same height |

**Room for the diagrams.** Where the three panels fit side by side, each side
panel folds into a narrow rail with its name and a button to open it again. The
Simulations rail shows how far a run has got. The browser remembers which panels
are folded. Focus folds both, hides the top, shrinks the bottom to one row with
run, pause, skip, speed, the clock, the timeline and the finding, and asks for full
screen. Escape or the Leave focus icon puts everything back as it was. A handle between
Current and Proposed gives one more height, from a fifth to four fifths, by drag or
arrow keys. A double click shares the height equally again, and the browser
remembers it too. A button beside the handle puts Proposed on top and Current
below, or back again; each keeps its height, and the browser remembers the order.

**Start.** An example is loaded and traffic is already drawn. Each stack changes
only when its own settings do. One button copies Current to Proposed, so users enter
only what they would change, and differences are highlighted. A stack can also come from an example. The
interface says what it read and what it could not, and warns against pasting state
files, which can contain secrets.

**Run.** The ticked failures play one after another from the top of the list, except
that what was just broken by hand plays first,
each on both stacks on one clock. One is ticked at first, and one box ticks them all. Each result shows as its
failure ends. A failure that has run is selected by clicking anywhere on its tile
but its box, which alone ticks and unticks it. It opens at its end, paused, with its
result and its whole log, without playing again; Run then plays it from the start
as a fresh run, its timeline and events building up again, or carries on with the
failures still to run. No result shows
before Run. After a change to a stack, the customers or the goal, the last run
stays on screen where it stopped, marked as the last run, until Run starts a new
one. One button says Run, or Pause while playing, and Run carries on after a pause
if nothing changed. The timeline fills in as the clock moves. When it ends, or is
skipped, one sentence states the finding from the results, never from fixed text.
The sentence turns into a bar: green when Proposed meets the goal, red when it
does not. With some simulations selected, or Custom, each result shows this way
and stays 4 s before the next one plays; green then fades back to a plain line,
and red stays until the next one starts. With Test all, the results wait for the
end, where one bar says in how many failures Proposed met the goal, and stays.
Either bar has × to close it sooner, which also moves on to the next failure.
With reduced motion nothing fades and results do not wait.
Reset clears everything except the stacks, the customers and the goal: the run,
the attempts and what was broken in Custom. What is ticked goes back to every
built-in simulation.

**Tune.**

1. Settings that can change the selected failure sit above the Proposed diagram.
   They use vendor names, with a plain explanation and a docs link. The result
   waits for Run.
2. A dashed outline shows the outage of the run before. A dotted line marks the
   goal.
3. Ticking more failures shows whether a fix breaks something else. Their results
   join the same attempt.
4. A missed failure offers one change that fixes it. The change is found by
   simulating, so it always works in the model. If none works, it says so.
5. Each run is saved as an attempt with its score and monthly cost. Selecting one
   restores it and its result.
6. The last simulation in the list, Custom, is the one that clicks in a diagram
   change. It runs alone: ticking it unticks the others, and ticking another unticks
   it. "Test all" ticks every other simulation, as a fresh page and Reset do. With
   it unticked, or while another simulation plays, the diagram says to
   tick Custom and changes nothing. Ticked, with nothing broken, it is normal traffic.
   Clicking a region in a diagram takes it down, and clicking again brings it back.
   Clicking a zone opens a menu beside it: zone outage, partial outage, network
   impairment, no capacity, and back to normal. One of them holds at a time. They
   reach every stack that runs there, as a real outage would. A stack in another
   region is not touched. The menu also has zonal shift, set apart as the visitor's
   own response, because it moves only the load balancer of that stack. Partway through a run, the run carries on from that
   moment with the change. Otherwise it waits for Run. What was broken by hand
   joins the list of failures, the attempt, the share link and the report. When
   several things fail, recovery is the longest of their recoveries. The last 30 s
   are closed to clicks, because a run could not show a recovery from them.
7. Clicking a target opens a menu beside it: restart, shut down, terminate, drain,
   slow down, and what undoes each. Draining goes together with any of the others.
   It touches that target in that stack only.
   Starting takes 60 s, and then the target has to pass its health checks.
   Terminated targets stay gone. Targets shorter than 24 px have no name and no
   menu, and then clicking anywhere on a zone opens the menu of the zone.
8. Either stack expands to take most of the height, in Focus too. The other one
   shrinks to a strip that still shows its name, size and state. Showing both again
   brings back the height the handle gave each.

**Finish.** A summary lists what to change, what still misses, and the monthly
cost of both stacks. It copies a share link, shows the report, exports the
stack, and exports Proposed for CI as a `stack.yaml` for the command line
(section 6). View report shows the report in Finish's place, as Export stack does,
with Download report and Back to Finish. The report shows in a frame of a blank
page of our own, whose policy lets in the report's own styles and fonts and
nothing else, no scripts even if that policy changes, and Escape leaves Finish
from inside it too. It is the report that downloads, with its links opening in a
new tab.

**Export stack.** Proposed, as tuned, as one Terraform file for the AWS provider
6, in Terraform's purple. It shows what to fill in for each region (VPC, a subnet
per zone, an image, the certificate when imported), what came from the tuning,
and what AWS has no setting for (traffic, customers, how clients treat DNS, the
goal), which the file lists as comments. Behind Global Accelerator it sets no
DNS failover threshold, as AWS advises. A copy button stays over the code as it
scrolls. Fixed targets become instances spread over the zones; auto scaling
becomes a launch template, an Auto Scaling group and a CPU tracking policy.
Failover and latency routing use CNAME records, as an alias record cannot keep
the tuned TTL. Global Accelerator's name is an output, and with an ACM
certificate a Route 53 record points the domain at it. Every value the simulator
models is written out, as Terraform's defaults differ from AWS's. An ALB with
targets in one zone gets a second subnet in another zone, for the ALB alone, as
AWS needs two. A value the file cannot hold is refused with the reason. Security groups, listener rules and tags
are left to the user.

**Report.** One HTML file that works offline, fits a phone and prints one topic to a
page, with no scripts and no outside files. It holds no Terraform: that is
Export stack's. Its logo leads to `loadbeam.io`. The chosen failure opens it,
measured against the availability goal as an SLO: whether each stack keeps it,
the share of the month's error budget the failure used or when the budget runs
out, the month's availability and the requests served during the failure. A
table shows the same failure against each availability target offered. Both
topologies show moving traffic with a way to pause it. One clock shows both
stacks: when each first reacted and recovered, both outage plots with each
routing change marked, and every change side by side with the setting behind it,
the first difference marked. Every failure tested follows, with both outage plots
and the budget each used, the worst one named first. Then the changes as a diff,
both configurations with the changes marked, and the cost of each part side by
side with the difference, an arrow for its direction and the changes marked as
in the configuration, a month, a year and per million requests. Each line of
both bills follows with its quantity and price. It also holds the share link,
the date, the release and engine versions, what is not counted, the sources and
the landing page's line on product names.

Each line of the bill links to its form in the AWS Pricing Calculator and lists the
values to enter. AWS offers no link that fills them in: it creates one only after a
person saves an estimate on its servers. The calculator leaves out Global
Accelerator, so that line links to its pricing page. The form addresses are not
documented by AWS, so check them before each release.

Rules for drawing:

- Ribbon width is requests per second and colour is the outcome. A ribbon runs to
  every target, and gets thinner as there are more of them.
- One dot stands for a fixed number of requests a second, written below the clock.
  Dots run from the client to the target, and there are more of them when there are
  more requests. Above 14,000 requests a second each one stands for more.
- Each target shows its load, or why it is not serving.
- Each zone shows how many of its targets are serving, in smaller type when the
  zone is squeezed. Where zones are too thin for a line each, their region shows
  the total.
- Only components in the traffic path are drawn in it. Global Accelerator is;
  Route 53 is not, because it only answers lookups.
- Failure is the only loud colour. Failure reasons also differ by pattern and
  label.
- Beside each simulation, a mark says where it is, as in a CI run: a grey ring
  while it waits, an amber ring that turns while it runs, then a green tick if the
  proposed stack meets the goal or a red cross if it misses. The current stack's
  result does not change it. The ring follows the clock of the run, so it stops
  when the run pauses, and it stays still when motion is turned off.
- No metric tiles, gauges or decorative animation. The report's SLO cards,
  with their error budget bar, are the one exception. The tour below is the only
  tour.

**Tour.** A first visit, but not one that opens a share link, starts with a
welcome: Start the tour or Close. Either is remembered in the browser, and the ?
in the top bar starts the tour again. Ten steps outline one part each, or the rail
of a folded panel, and dim the rest: the goal, the stacks, the simulations, the
live traffic, Run, then Finish, Export stack, View report, the report and Download
report. From Finish on it shows a finished sample: the first example with every
built-in failure tested, simulated in a worker of its own, so nothing the visitor
set or ran changes: a run waits behind the tour and carries on after, and the tab
they had comes back. The sample's results are the engine's, met or missed. Each
step's title takes keyboard focus, Back and Next move between steps, and Escape or
× ends the tour. On a narrow screen the tour opens the tab that holds each part,
and on a phone its card is a sheet along the bottom, or the top when the part is
low. Under reduced motion the outline moves without sliding.

**Events.** The run as a log, one line per event: its time after the failure to a
tenth of a second, the stack (CUR in blue or PRO in gold, with the full name for
screen readers),
what happened, and the setting and value behind it. A line in the failure colour
marks when the failure begins; Custom's own breaks say so instead. What both
stacks did alike is one line, tagged BOTH. During a run each line appears when the clock first reaches
it, before a steady cursor at the clock, and stays if the clock is moved back;
once the failure has played to its end the whole log shows. All, Current or Proposed shows one stack's lines, Follow the clock
keeps the newest in view, and Copy log copies what is shown as plain text and
says Copied.
Clicking a line pauses and moves the clock to it. The log is dark in either theme,
as a terminal is, and on a phone each event takes three short lines.

On a wide screen, every tab but Status has a handle on the bar's top edge that
raises the bar over the diagram, as far as half the window. The diagram keeps its
size behind it. Arrow keys, Page Up, Page Down, Home and End move the handle, and a
double click puts it back. The height comes back on return to the tab within a
visit, and every visit starts at the usual height. Status always shows the
timeline at the usual height. On a phone there is no handle: the page already
scrolls.

Below 1120 px wide, the three panels become tabs and the bottom stays in place.
There are no rails, Focus or handle: the tabs already show one panel at a time.

**Accessibility:** WCAG 2.2 AA, full keyboard use, no meaning carried by colour
alone, a table for every chart in the cockpit. In the report, words beside each
chart give its outcome. Under reduced motion, nothing plays by itself.

### 5.1 Examples

Examples fill in both stacks and select a failure. Each one teaches one thing.

| Example | Current | Proposed | Failure | Shows |
|---|---|---|---|---|
| First visit | One region | Two regions, Global Accelerator | Lose 1 region | What a second region buys |
| DNS or anycast | Two regions, Route 53 | Two regions, Global Accelerator | Lose 1 region | DNS caching delays recovery |
| Most targets down | ALB, defaults | ALB, routing and DNS failover at 50% | 6 of 10 targets crash | Using dead targets trades errors for spread |
| Slow target | ALB, round robin | ALB, least outstanding | 1 target slows down | Algorithm choice under a slow host |

### 5.2 Share links

Both stacks, customers, goal, the failures tested with their counts and the one on screen live in the URL fragment as `#v1.<payload>`, so it is never sent
to the server. Links are untrusted input: maximum 8 KB, room for a split across every country, parsed against a strict
schema, range-checked, unknown fields rejected, never rendered as HTML. The
engine checks every scenario again before it runs, so no value from a link
becomes an object key, and a test proves `__proto__` and its kind are refused. An
invalid link shows what is wrong and loads the default scenario. A link from
before countries opens with each old place mapped to the nearest country, and
says that its results may differ. A link from before counts, when "Most targets
fail" was a failure, opens with targets crashing instead, as many as it took:
60% of the current stack's main-region targets, rounded up. It says that its
results may differ.

Links record the engine version. When it differs, the UI says results may vary.

A link may also ask, before its fragment, to open on Proposed: `?view=proposed`
shows Proposed large with Current folded, and the Events tab with only
Proposed's events. A command line report's link asks for it, since it holds the
file's one stack as both. Any other value is ignored.

### 5.3 Page not found

An unknown address answers 404 with a terminal that types `terraform apply`. The
plan creates `aws_page.the_one_you_wanted`, wakes the on-call intern and
destroys a bucket called `definitely-not-a-backdoor`; the apply fails with a
404. It ends with "It’s a 404." and links back to the simulator and to
`loadbeam.io`. Both sites answer an unknown address this way. The run is the same for every address, which is never shown. A key or a
click skips to the end; with reduced motion the whole run shows at once. Without
JavaScript the ending shows alone. Search engines are asked not to index it.

### 5.4 Requirements

Loadbeam runs in the visitor's browser, so the browser and the device are all it
needs. No account, plug-in or install, and nothing after the page loads.

| | Minimum |
|---|---|
| Browser | Chrome or Edge 123, Firefox 125, or Safari 17.5 |
| Operating system | Windows 10, macOS 12 Monterey, iOS or iPadOS 17.5, Android 10, or a 64-bit Linux that runs one of those browsers |
| Memory | 4 GB in the device |
| Processor | Any dual-core laptop or desktop, or a recent phone |
| Screen | 360 px wide |
| JavaScript | On |

**Why these browsers.** The theme's colours use CSS `light-dark()` and the help
uses the `popover` attribute. Every major browser has had both since Safari 17.5
in May 2024. The operating systems are the oldest those browsers run on, from
Google's Chrome system requirements and Apple's Safari 17.5 release notes.

**Capacity.** The largest scenario the engine accepts is the one in section 4.5:
4 regions, 60 targets, 20 client groups and 20 simulated minutes. One change
reruns up to 12 simulations. At that size the 12 take about 4.2 s on one
2.3 GHz server core, about 350 ms each, and the simulator splits them across
workers. A small stack takes a fraction of that. The interface accepts up to 10,000 targets by simulating them
as 60 groups (section 4.5), so a larger fleet takes no longer. The simulator's
tab uses about 200 MB of memory, of which the engine needs under 20 MB.

These figures are measured, not promised. The processor line is a guide: below
it, Loadbeam still works and the largest scenarios take longer. It has not been
measured on a low-end phone.

## 6. Command line

Design and check a stack from your terminal, and block pull requests that
break it. `loadbeam` runs a stack file through failures such as a crashed
target or a lost zone, with the same engine as the simulator, and tells you
whether the stack recovers within your goal. Like the website, it sends nothing
anywhere: no account, no API key, no network requests.

#### Command-line conventions

Every command follows these rules, so the next one works the way people
already expect. A change that breaks one needs a reason written here first.

- **Settings are named by path everywhere:** `stack.interval`, `load.shares`.
  Options, messages, `explain`, `--json` and the docs use the same paths, and
  AWS names are accepted wherever a path is.
- **An option that fills one field is named after the field's last part:**
  `--shares` fills `load.shares`, `--traffic` fills `load.traffic`. An option
  with no matching field, such as `--no-pace`, needs its reason in this
  section's pages.
- **The stack file is `stack.yaml` in the current folder.** `-f <file>` names
  another, for every command that reads or writes one.
- **`--out -` is the dry run** for any command that writes a file: the file
  goes to standard output and nothing is written.
- **Standard output holds one thing a script reads:** the results, the JSON,
  or the file. Questions and warnings always go to standard error, and with
  `--json` or `--out -` so does every other message.
- **Questions are asked only in a terminal, never when `CI` is set,** and
  every question has an option, so a script or agent can give the answer.
- **A renamed option keeps working** for at least one minor release, with a
  warning that names the new one.
- **Every limit and refusal names the setting, the value, the limit and the
  reason,** such as "stack.maxPerZone is 5000, but a stack has at most 10,000
  targets, so with 9 zones it can be at most 1111."
- **User-facing words are infrastructure terms:** regions, zones, targets,
  customer locations, not internal names.
- **An optional value is shown commented out with its default,** as a Linux
  configuration file does. Uncommenting it, even with the same value, makes it
  yours.
- **`--help` anywhere on the line prints the command's help,** and
  `loadbeam help <command>` prints the same. Every help screen points to
  `loadbeam explain`, and `explain` back to `loadbeam help`.
- **Familiar tools are the model, but the docs, help and README never name
  them.** Each convention stands on its own.

### 6.1 Quickstart for the command line

Test a stack against outages from your terminal in a few minutes.

#### Introduction

`loadbeam` is the command line for Loadbeam. It runs a stack file through the
failures you choose, with the same engine as the simulator, and tells you
whether the stack recovers within your goal.

In this guide, you'll create a stack file, run it, and commit it beside your
Terraform, ready to check on every pull request.

#### Prerequisites

This guide assumes that:

- You have Node.js 22.13 or newer. There is nothing to install: `npx`
  downloads `loadbeam` the first time you run it.
- You know roughly how many requests a second your service handles, and which
  AWS regions it runs in.

> [!NOTE]
> `loadbeam` makes no network requests and needs no account or API key. Your
> stack file never leaves your machine.

#### Creating a stack file

1. In the repository that holds your Terraform, run:

   ```sh
   npx loadbeam init
   ```

2. Answer the questions about your regions, traffic and recovery goal. Press
   Enter to keep the default shown in brackets.
3. Check that `stack.yaml` was created. Each setting has a comment that says
   what it is and the values it takes.

For every question and option, see 6.3 Creating a stack file. To look up any
setting, see 6.2 Explaining a setting. You can also build a stack in the
simulator and export it: choose **Finish**, then **Export for CI**.

#### Running the stack

1. Run the stack file. `loadbeam run` reads `stack.yaml` in the current
   folder:

   ```sh
   npx loadbeam run
   ```

2. Watch each failure play out at the simulator's speed, or press any key to
   skip to the result. Then read the verdict on the last line:

   ```text
   Goal: recover within 45 s, and keep 99.9% availability.
   Cost: $5,339 a month.

   1 target crashes
      +0.0s  1 target crashes begins
     +33.0s  1 target removed in us-east-1  UnhealthyThresholdCount 2
     The stack recovers in 55 s, 10 s over the goal. 5,996 failed requests: connection refused. Misses the goal.

   Lose 1 zone
      +0.0s  Lose 1 zone begins
     +30.0s  The load balancer stops using us-east-1a  nodeFailover 30
     ...

   Misses the goal in 2 of 3: Lose 1 zone, Traffic doubles.
   ```

Each event names the setting behind it. Here, `UnhealthyThresholdCount` and the
30-second health check interval keep the crashed target in service for 33
seconds. For a file that isn't `stack.yaml`, add `-f`, such as
`npx loadbeam run -f checkout.yaml`.

#### Committing the stack file

Commit `stack.yaml` next to your Terraform. The values in it are the
requirements for your infrastructure, and every run checks them against your
goal.

#### Next steps

- To try another value for one run, see 6.5 Overriding a setting.
- To compare combinations and save the cheapest that meets the goal, see 6.6
  Comparing settings.
- To check the stack on every pull request, see 6.10 CI/CD pipelines. Name the
  version, such as `npx loadbeam@0.13.0 run`, so a new release never changes a
  result in the middle of a pull request.
- To measure the values `init` left commented out, see 6.3 Creating a stack
  file.
- To add an HTML report or JSON output, see 6.7 Options and reports.

### 6.2 Explaining a setting

Look up what a setting means, its AWS name and the values it takes, from your
terminal.

#### About loadbeam explain

`loadbeam explain` describes a setting in the stack file. It takes the same
paths as `--set` and `--vary`, and reads from the same rules that check your
file, so what it says always matches what `loadbeam` accepts. Use it while you
edit a file, and whenever a message names a setting you don't know.

#### Naming a setting

Name a setting by its path in the file: the section, a dot, then the key. For
example, `stack.interval`, `load.traffic` or `goal.recovery`. Every command,
message and option uses the same paths.

If a path doesn't exist, `loadbeam` stops and suggests the nearest ones. It also
matches AWS names:

```sh
npx loadbeam explain healthcheck
```

```text
A stack file has no setting healthcheck. Did you mean stack.healthCheckType (HealthCheckType), stack.interval (HealthCheckIntervalSeconds) or stack.timeout (HealthCheckTimeoutSeconds)?
```

Lists, such as `stack.regions`, `load.shares` and `failures`, have a path too,
and are edited in the file.

#### Explaining one setting

Give the path of the setting:

```sh
npx loadbeam explain stack.interval
```

```text
stack.interval: Check interval
  Time between health checks of a target. Shorter finds failures sooner, and
  makes a slow target easier to mistake for a dead one.

  AWS name   HealthCheckIntervalSeconds
  Terraform  aws_lb_target_group, health_check.interval
  Values     5 to 60, in seconds
  Default    30

  Related: stack.unhealthy, stack.timeout
```

#### Listing the settings in a section

Give a section, such as `stack`, `load` or `goal`, to list its settings. Run
`loadbeam explain` with nothing after it to list the sections.

```sh
npx loadbeam explain stack
```

```text
stack: The stack to test

  regions           Regions: a list of 1 to 4 regions, each with its id and zones, the main one first
  entry             Entry point: alias, failover, latency, accelerator
  balancer          Load balancer: ALB, NLB
  targetsPerZone    Targets per zone: 1 to 5,000
  ...

Run loadbeam explain stack.<setting> for more, or loadbeam help for the commands.
```

#### Finding a setting by its AWS name

If you know the AWS name, `explain` finds the setting:

```sh
npx loadbeam explain HealthCheckIntervalSeconds
```

```text
HealthCheckIntervalSeconds is stack.interval in a stack file.

stack.interval: Check interval
  ...
```

A name that isn't a setting is refused with exit code `2`, with the nearest
matches. Add `--json` to get the same information as JSON, for scripts and
coding agents.

#### What explain says about limits

Some settings have effects that their range doesn't show, and `explain` says
so. Large numbers are written with commas, such as 1,000,000.

- **`load.traffic`**: each failure simulates up to 600,000 requests one by one.
  With more over the run, traffic and capacity are scaled down together, so
  targets stay as busy and the results hold, and failed requests are scaled
  back up.
- **`load.responseKb`** changes only the cost, through data transfer. Targets
  and links don't slow down for bigger responses.
- **`stack.capacity`** is per target on `stack.instanceType`. Editing the type
  by hand leaves it as it is. Change both together, or run
  `loadbeam run --set stack.instanceType=<type> --save`, which scales it by the
  vCPUs, as the simulator does.

#### Explaining a cause that isn't a setting

Each event in a run names the cause behind it, such as `nodeFailover 30`. Most
causes are settings, but some are what AWS does by itself, and some follow
from other settings. `explain` knows them all, says who sets each one, and
names the settings related to it:

```sh
npx loadbeam explain nodeFailover
```

```text
nodeFailover: A lost zone leaves DNS
  When a zone is lost, the address of its load balancer node leaves the load
  balancer's DNS name. AWS checks every node and removes a dead one, but
  doesn't say how fast, so the simulator takes 30 s. Clients that kept the
  address go on using it for up to 60 s, the TTL of the load balancer's own
  DNS name. So when clients find the stack through DNS, no setting recovers
  from a lost zone in under about 90 s. Global Accelerator moves traffic
  itself, without waiting for DNS.

  Set by AWS, so it is not in a stack file.

  Related: stack.entry, stack.dnsPercent
```

When a lost zone misses a recovery goal shorter than that, the run says so
under the result and suggests `--set stack.entry=accelerator`, since no other
setting can meet it.

### 6.3 Creating a stack file

Generate a stack.yaml from what you know about your service.

#### About loadbeam init

`loadbeam init` writes `stack.yaml` from a few facts about your service: its
regions, traffic, load balancer and recovery goal. It sizes the targets so that
at peak each region serves the customers nearest it, or with one region or
Route 53 failover the main region serves them all, with its targets at most 70%
busy, and at most 90% busy in the zones left when one is lost. Every other
setting takes the simulator's default, with a comment that says what it is and
the values it takes. You can change any value later, by editing the file or
with `--set`.

A first run of the stack `init` writes meets its goal, so a new user starts
from a stack that works and explores from there. So its defaults are three
zones, auto scaling on, a goal of 120 s, which DNS failover can meet, and two
failures: a target crashes and a zone is lost. Traffic doubling takes longer
than that goal even with auto scaling, because scaling waits for CPU to stay
high and then for new targets to boot, so it is left for you to add with
`--failures target,zone,surge`.

`init` never replaces an existing file unless you add `--force`. To write
another file, add `-f`, such as `-f checkout.yaml`. To see the file without
writing it, add `--out -`.

#### Creating a stack file in a terminal

1. Run:

   ```sh
   npx loadbeam init
   ```

2. Answer each question. Press Enter to keep the default shown in brackets. An
   answer it can't use is explained, and the question asked again.

   ```text
   Regions, the main one first [us-east-1]: us-east-1, us-west-2
   Zones in each region: one number, or one for each [3]:
   Requests a second on a normal day [1000]: 2400
   Customers, load.shares: worldwide, or locations with shares [worldwide]: us 60, germany 25, japan 15
     us is 3 locations in a stack file. Split by population: us-east 22.8, us-central 22.8, us-west 14.4.
   Load balancer: ALB or NLB [ALB]:
   Entry point: failover, latency or accelerator [failover]: accelerator
   Recover within, in seconds [120]: 45
   Availability: 0.99, 0.999, 0.9995 or 0.9999 [0.999]:
   ```

3. Read the summary. It lists the values you still need to measure.

   ```text
   Wrote stack.yaml: 2 regions, 2,400 requests a second, recover within 45 s at 99.9%.
   It has 6 targets in each zone, so at peak each region serves the customers nearest it with its targets at most 70% busy, or 90% with a zone lost.
   2 values are defaults, commented out. Measure each and uncomment it before you rely on a result:
     load.peak       The busiest hour's traffic against a normal hour's
     stack.capacity  Requests a second one target handles
   Next: npx loadbeam run
   ```

#### Creating a stack file in CI or from an agent

When it isn't run in a terminal, or `CI` is set, `init` asks nothing. Pass
values as options, and the rest take their defaults:

```sh
npx loadbeam init \
  --regions us-east-1,us-west-2 \
  --traffic 2400 \
  --entry accelerator \
  --recovery 45
```

| Option | Sets | Default |
|---|---|---|
| `--regions <list>` | Regions. The first is the main region: with `failover` it takes all traffic, and Lose 1 region takes it out | `us-east-1` |
| `--zones <n>` | Zones: one number for every region, or one for each, such as `3,3,6` | `3`, or all a region has when fewer |
| `--traffic <n>` | `load.traffic`: requests a second on a normal day | `1000`, commented out |
| `--shares <list>` | `load.shares`: `worldwide`, or customer locations with shares, such as `us=60,germany=40` | `worldwide` |
| `--balancer <type>` | `stack.balancer`: `ALB` or `NLB` | `ALB` |
| `--entry <type>` | `stack.entry`: `alias` or `accelerator` with one region; `failover`, `latency` or `accelerator` with two; `latency` or `accelerator` with more | The first listed |
| `--recovery <s>` | `goal.recovery`: recover within this many seconds | `120` |
| `--availability <n>` | `goal.availability`: `0.99`, `0.999`, `0.9995` or `0.9999` | `0.999` |
| `--failures <list>` | The failures to test, in the order to run them. Add `surge` to test traffic doubling, and `region` to test losing one | `target,zone` |
| `-f <file>` | The file to write | `stack.yaml` |
| `--out -` | Prints the file instead of writing it, for a dry run | Off |
| `--force` | Replaces a file that already exists | Off |

`--customers`, the 0.12 name for `--shares`, still works with a warning.

#### Choosing zones

AWS regions have 3, 4 or 6 zones. One number gives every region that many, so
it can be at most the smallest region's count. For more in a larger region,
give one number for each region, in the order of `--regions`:

```sh
npx loadbeam init --regions ca-central-1,ca-west-1,us-east-1 --zones 3,3,6
```

A number a region can't have is refused with the regions that limit it:

```text
ca-central-1 and ca-west-1 have 3 zones, so one number for every region is 1 to 3. Give one for each region instead, such as 3,3,6.
```

#### Choosing where customers are

Where customers are decides which region serves them and how far their requests
travel. **Worldwide**, the default, spreads customers across 59 customer
locations by their number of internet users. Use it when your customers are
everywhere or you don't know yet.

**Your own split** names customer locations and a share for each, and sets
`load.split` to `own`. Take the shares from your analytics, such as requests by
country in your CDN or load balancer logs:

```sh
npx loadbeam init --shares us=60,germany=25,japan=15
```

- **Locations** are the names in the first column of Customer locations
  (section 6.4). The United States, Canada, Australia and India are split into
  parts, because their customers reach different regions. Give the country,
  such as `us`, to split it by population, or name the parts yourself.
- **Shares** are proportions, so they don't need to add up to 100: `us=3,germany=1`
  is the same as `us=75,germany=25`. Leave out every share to split evenly.
- **Names** ignore case, spaces and hyphens, so `United Kingdom` works. A name
  that isn't a customer location is refused, with the nearest match.

To list every location in your terminal, run `npx loadbeam explain load.shares`.
China and Russia aren't included, for the reasons in Customer locations. For a
country that isn't listed, choose the nearest one that is.

#### Measuring the values that matter

A result is only as good as the numbers in the file. The ones that matter most
describe your service, so `init` can't know them. It writes them commented out,
with their defaults, as a configuration file does:

```yaml
load:
  # The busiest hour's traffic against a normal hour's. Uncomment once measured.
  # peak: 1.3
```

A commented-out value runs with its default, and every run starts with a
warning, in your terminal and in CI:

```text
Warning: 2 values in stack.yaml are defaults, not measurements: load.peak, stack.capacity (for m7g.large).
Uncomment each once you've measured it. Results may not match your service until then. See loadbeam explain load.peak.
```

Measure each, then uncomment it with your value. An uncommented value is a
measurement, even if it's the same as the default, so `peak: 1.3` stops the
warning. `--save` uncomments a value it saves.

| Setting | Where to find it |
|---|---|
| `load.traffic` | In CloudWatch, the load balancer's `RequestCount` on a normal weekday, divided by the seconds in the period |
| `load.peak` | The busiest hour's traffic divided by a normal hour's |
| `stack.capacity` | A load test on one target of `stack.instanceType`: the requests a second it serves before its response time climbs |
| `stack.boot` | With auto scaling, the Auto Scaling group's activity history: from launch until the target passes its first health check |

> [!NOTE]
> The warning never changes the exit code, so it doesn't block a pull request.
> Files from 0.12 list these values under `assumed` instead. They still run and
> warn: set each value and take it out of the list.

### 6.4 Stack file

`stack.yaml` holds one stack, the stack to build, with the load, the goal and
the failures to test. Every setting has a comment saying what it is and what it
may be:

```yaml
apiVersion: loadbeam/v1
engine: 5
stack:
  regions:
    - id: us-east-1
      zones: 2
    - id: us-west-2
      zones: 2
  targetsPerZone: 8 # Targets per zone: 1 to 5000
  # Requests a second one target handles on m7g.large. Uncomment once measured.
  # capacity: 220
  instanceType: m7g.large # Instance type: an EC2 type the simulator offers
  interval: 30 # Check interval (HealthCheckIntervalSeconds), s: 5 to 60
  unhealthy: 2 # Failures to remove (UnhealthyThresholdCount): 2 to 10
  entry: accelerator # Entry point: failover, latency, accelerator
  # ...one line for each setting
load:
  traffic: 2400
  split: own
  shares:
    - country: us-east
      share: 22.8
    # ...one for each location
  # The busiest hour's traffic against a normal hour's. Uncomment once measured.
  # peak: 1.3
  responseKb: 5
goal:
  recovery: 45
  availability: 0.999
failures:
  - target
  - zone
  - surge
counts:
  target: 1
  slow: 1
  zone: 1
  region: 1
```

| Field | Holds |
|---|---|
| `apiVersion` | The shape of the file, `loadbeam/v1` |
| `engine` | The engine the results were checked on. See 6.12 Upgrades |
| `stack` | Regions and zones, targets, auto scaling, the load balancer, health checks, DNS and the entry point. Each setting names its AWS setting in brackets |
| `load` | Requests a second on a normal day, where they come from (`worldwide`, or `own` with `shares` from Customer locations below), the peak as a multiple (1 to 20) and the response size |
| `goal` | `recovery` in seconds (1 to 270), and `availability`: 0.99, 0.999, 0.9995 or 0.9999 |
| `failures` | Any of `target`, `slow`, `zone`, `region`, `surge` and `certificate`, each once. They run in the order listed |
| `counts` | How many targets, zones or regions `target`, `slow`, `zone` and `region` break |

`load.traffic`, `load.peak`, `stack.capacity` and `stack.boot` may be left out
or commented out. Each then takes its default and counts as not measured
(section 6.3): `stack.capacity` the default for the file's instance type, and
`stack.boot` only with auto scaling. Every other field is required.

To look up any setting from your terminal, run `loadbeam explain` with its path
(section 6.2).

#### Customer locations

These are the locations customers can be in, in a stack file. For your own
split, use the name in the first column for `country` in `load.shares`, or with
`init --shares`. The United States, Canada, Australia and India are split into
parts, because their customers reach different AWS regions.

**Worldwide share** is how `split: worldwide` spreads customers, by each
location's internet users from DataReportal's Digital 2025 reports. Countries
split into parts divide their users by population. A test checks this table
against the engine's list.

| In the file | Country or part | Worldwide share |
|---|---|---|
| `argentina` | Argentina | 1.2% |
| `australia-east` | Australia (East) | 0.7% |
| `australia-west` | Australia (West) | 0.1% |
| `austria` | Austria | 0.3% |
| `bangladesh` | Bangladesh | 2.2% |
| `belgium` | Belgium | 0.3% |
| `brazil` | Brazil | 5.3% |
| `canada-east` | Canada (East) | 0.7% |
| `canada-west` | Canada (West) | 0.4% |
| `chile` | Chile | 0.5% |
| `colombia` | Colombia | 1.2% |
| `czechia` | Czechia | 0.3% |
| `denmark` | Denmark | 0.2% |
| `egypt` | Egypt | 2.8% |
| `fiji` | Fiji | under 0.1% |
| `finland` | Finland | 0.2% |
| `france` | France | 1.8% |
| `germany` | Germany | 2.3% |
| `greece` | Greece | 0.3% |
| `hong-kong` | Hong Kong | 0.2% |
| `hungary` | Hungary | 0.3% |
| `india-north` | India (North) | 18.7% |
| `india-south` | India (South) | 4.7% |
| `indonesia` | Indonesia | 6.1% |
| `ireland` | Ireland | 0.2% |
| `israel` | Israel | 0.2% |
| `italy` | Italy | 1.5% |
| `japan` | Japan | 3.2% |
| `kenya` | Kenya | 0.8% |
| `malaysia` | Malaysia | 1.0% |
| `mexico` | Mexico | 3.2% |
| `morocco` | Morocco | 1.0% |
| `netherlands` | Netherlands | 0.5% |
| `new-zealand` | New Zealand | 0.1% |
| `nigeria` | Nigeria | 3.1% |
| `norway` | Norway | 0.2% |
| `pakistan` | Pakistan | 3.4% |
| `peru` | Peru | 0.8% |
| `philippines` | Philippines | 2.8% |
| `poland` | Poland | 1.0% |
| `portugal` | Portugal | 0.3% |
| `romania` | Romania | 0.5% |
| `saudi-arabia` | Saudi Arabia | 1.0% |
| `singapore` | Singapore | 0.2% |
| `south-africa` | South Africa | 1.5% |
| `south-korea` | South Korea | 1.5% |
| `spain` | Spain | 1.3% |
| `sweden` | Sweden | 0.3% |
| `switzerland` | Switzerland | 0.3% |
| `taiwan` | Taiwan | 0.6% |
| `thailand` | Thailand | 1.9% |
| `turkiye` | Türkiye | 2.2% |
| `ukraine` | Ukraine | 0.9% |
| `united-arab-emirates` | United Arab Emirates | 0.3% |
| `united-kingdom` | United Kingdom | 2.0% |
| `us-central` | United States (Central) | 3.5% |
| `us-east` | United States (East) | 3.5% |
| `us-west` | United States (West) | 2.2% |
| `vietnam` | Vietnam | 2.3% |

China and Russia aren't included. Latency through China's firewall doesn't
follow distance, and sanctions keep most services out of Russia. For a country
that isn't listed, use the nearest one that is.

### 6.5 Overriding a setting

Run the stack with a different value, without editing the file.

#### About overriding a setting

`--set` answers one question about your stack: what if this setting had another
value? It runs the stack with your value in place of the file's, for that run
only. The file doesn't change, so you can try an idea before you change the
file or the Terraform behind it.

Name the setting by its path in the file, such as `stack.interval`. To look up
a path, see 6.2 Explaining a setting.

#### Running with a different value

1. Run the stack with `--set` and the value to try:

   ```sh
   npx loadbeam run --set stack.interval=10
   ```

2. Check the first line. It names each value you changed and the one in the
   file:

   ```text
   With stack.interval 10 (30 in the file).
   Goal: recover within 45 s, and keep 99.9% availability.
   Cost: $5,339 a month.
   ...
   ```

To change more than one value, repeat `--set`:

```sh
npx loadbeam run \
  --set stack.interval=10 \
  --set stack.unhealthy=3
```

With `--json`, standard output holds only the JSON, and messages such as these
go to standard error.

#### Settings that change together

Some settings depend on others. When you change one, `loadbeam` changes the
others as the simulator would, and says so. For example, an NLB uses its own
algorithm and AWS's NLB defaults:

```sh
npx loadbeam run --set stack.balancer=NLB
```

```text
With stack.balancer NLB (ALB in the file).
To keep the stack consistent, as the simulator does, also stack.algorithm flow_hash, stack.crossZone false, stack.timeout 10.
```

`--set stack.instanceType` also scales `stack.capacity` by the vCPUs, as the
simulator does. A value the stack can't have is refused before anything runs,
with the rule it breaks:

```sh
npx loadbeam run --set stack.timeout=30
```

```text
stack.timeout=30: stack.timeout is 30, but it must be less than stack.interval, which is 30, so a check ends before the next one starts.
```

#### Saving the value

When the run meets the goal, add `--save` to write the values to the file:

```sh
npx loadbeam run \
  --set stack.interval=10 \
  --set stack.targetsPerZone=12 \
  --save
```

```text
...
Meets the goal in all 3 failures tested.
Saved to stack.yaml: stack.targetsPerZone 8 → 12, stack.interval 30 → 10.
```

`--save` changes only the values that differ and keeps every comment. A value
that was commented out is written in its place, uncommented, even when it equals
the default, because you chose it. It also sets `engine` to the version that
checked them. If the run misses the goal, nothing is saved and `loadbeam`
exits with 1, so a committed file always meets its goal:

```text
Not saved: stack.yaml keeps its values. Change them, or run without --save.
```

To save to another file and keep `stack.yaml` as it is, add `--out` with its
name. `--out -` prints the saved file instead, for a dry run.

> [!NOTE]
> To compare several values instead of trying them one by one, see 6.6
> Comparing settings.

### 6.6 Comparing settings

Run many combinations at once, see them side by side, and keep the best.

#### About comparing settings

Finding the right values one run at a time is slow: change a value, run, read,
and repeat. `--vary` runs every combination you ask for in one go, up to 100,
and puts the results in one table. Each run shows whether it meets the goal,
how long the stack takes to recover, the requests it fails, and what it costs a
month.

The table marks the best run: the cheapest that meets the goal in every
failure. You choose the run to keep, and `loadbeam` saves its values to the
file, exactly as they were tested. Nothing runs again.

#### Comparing values

1. Give `--vary` each setting to compare, with its values:

   ```sh
   npx loadbeam run \
     --vary stack.interval=10,30 \
     --vary stack.targetsPerZone=8..14:2
   ```

2. Read the table. Runs that miss the goal are in red.

   ```text
   8 runs, each testing 3 failures.
   Best: #3, the cheapest that meets the goal in every failure.

    #  interval  targetsPerZone  Goal        Recovers     Failed  Per month
    1  10        8               misses 2/3     never  2,157,362     $5,339
    2  10        10              misses 2/3     never    182,081     $5,815
    3  10        12              meets           30 s     45,960     $6,292
    4  10        14              meets           30 s     45,893     $6,768
    5  30        8               misses 3/3     never  1,252,872     $5,339
    6  30        10              misses 3/3     never    214,838     $5,815
    7  30        12              misses 1/3      59 s     78,407     $6,292
    8  30        14              misses 1/3      64 s     80,727     $6,768
   ```

3. Choose the run to keep. Press Enter for the best one, or type another run's
   number:

   ```text
   Save a run to stack.yaml? Enter its number, Enter for #3 (best), or n to skip: 4
   Saved run #4 to stack.yaml: stack.targetsPerZone 8 → 14, stack.interval 30 → 10.
   ```

#### Writing the values to try

| Written | Values tried |
|---|---|
| `3..6` | Every whole number from 3 to 6 |
| `5..30:5` | From 5 to 30, going up 5 at a time: 5, 10, 15, 20, 25 and 30 |
| `10,30` | Each value in the list. Also for choices, such as `ALB,NLB` or `true,false` |

The number after `:` is the step: how far apart the values are. Without it, a
range goes up 1 at a time, so `5..30` is 26 runs and `5..30:5` is 6. A step
keeps a wide range under the limit of 100 runs. The last value is the end of
the range only when the step lands on it: `5..30:10` tries 5, 15 and 25.

Each `--vary` multiplies the runs: two values of one setting and four of
another make 8. More than 100 is refused before anything runs, with the number
it would have been. Every combination is checked before anything runs, and so
is a `--save` run number that doesn't exist. A setting is given once: with
`--set`, or with `--vary`. `--report` and `--summary` describe one run, so they
don't work with `--vary`.

#### Reading the table

- **Goal** says whether the run meets the goal in every failure, or in how many
  it misses.
- **Recovers** is the slowest recovery across the failures: `never` when the
  stack doesn't recover from one, and `—` when no request fails.
- **Failed** is the requests lost across all the failures.
- **Per month** is what the stack costs, as the report's bill totals it.
- **Best** is the cheapest run that meets the goal in every failure. Between
  two that cost the same, the faster wins. If none meets the goal, the output
  says so and names the closest.

Under the table, runs that also change another setting to keep the stack
consistent say which, such as `#2: stack.algorithm flow_hash`.

`loadbeam` exits with 0 when at least one run meets the goal, and 1 when none
does.

#### Saving a run in a script or CI

Nothing is asked in CI, from a coding agent, or anywhere that isn't a terminal.
Choose the run with `--save`:

```sh
npx loadbeam run \
  --vary stack.interval=10,30 \
  --vary stack.targetsPerZone=8..14:2 \
  --save best
```

Or a run's number, such as `--save 4`. A run that misses the goal is never
saved, and `loadbeam` exits with 1:

```text
Run #7 misses the goal in 1 of 3 failures.
Not saved: stack.yaml keeps its values. Change them, or run without --save.
```

With `--json`, every run is printed with its values and full results.

#### Saving to another file

To keep `stack.yaml` as it is, save the run to a new file:

```sh
npx loadbeam run --vary stack.interval=10,30 \
  --save best --out checkout-stack.yaml
```

To print the stack file instead, use `--out -`. The stack file goes to
standard output, and the table and messages go to standard error, so only the
file lands in `checkout-stack.yaml`:

```sh
npx loadbeam run --vary stack.interval=10,30 \
  --save best --out - > checkout-stack.yaml
```

> [!NOTE]
> Without `--out -`, `> checkout-stack.yaml` would capture the table and the
> results, not a stack file.

### 6.7 Options and reports

By default `loadbeam` prints the goal, what the stack costs a month, the events log and a verdict. `--json` has the cost as `monthlyCost`. Options add an HTML
report, JSON for scripts and agents, or a Markdown summary.

| Option | Does |
|---|---|
| `--report <file>` | Writes the report as one HTML page: the verdict, the SLO for each failure, what the stack did and the setting behind it, the traffic, the configuration and the cost |
| `--json` | Prints every result, and every event with the setting behind it, for scripts and agents |
| `--summary <file>` | Also appends a Markdown table, for `$GITHUB_STEP_SUMMARY` or a pull request comment |
| `--plan <file>` | First checks the file against a Terraform plan from `terraform show -json`. See 6.9 Checking the Terraform plan |
| `--state <file>` | The same, against the state after `terraform apply` |
| `--no-color` | Plain text. Colour is also off when output is not a terminal, or `NO_COLOR` is set |
| `--no-pace` | Prints the results at once. In a terminal they play at the simulator's speed, 16 simulated seconds to a real second, and any key skips to the end. They never play with `--json`, `--out -`, `--summary` or `--vary`, when output isn't a terminal, or when `CI` is set |

```sh
npx loadbeam run --report report.html
```

The report is built from the website's report, for one stack and every failure
the file tests. It works offline and prints, with no scripts and nothing from
outside. It differs from the website's in what one stack calls for:

- The headline is the verdict for the file, such as "Misses the goal in 3 of 4
  failures", and the header names the file.
- Each failure's card leads with the recovery goal, as the exit code does. The
  SLO comes second, and the budget bar follows the SLO, which can hold while
  the goal is missed.
- The SLO table has a column for each failure, and each failure has its own
  timeline, stages, events with their settings, and traffic.
- Configuration and cost are the one stack's, totalled by part. There is
  nothing to compare, so no differences and no line-by-line bill.
- Its link opens the file's stack in the simulator as both stacks, on Proposed
  and its events (section 5.2).

```sh
npx loadbeam run --json | jq -r '.failures[] | select(.met | not) | .name'
```

### 6.8 Exit codes

The exit code says whether the stack met the goal, so CI can block a pull
request on it without reading the output.

| Code | Means |
|---|---|
| `0` | The stack meets the goal in every failure tested |
| `1` | It misses the goal in at least one |
| `2` | The file or the command cannot be used, or the run stopped |
| `3` | The file does not match the Terraform plan given with `--plan`, or the state given with `--state`, so nothing was run |

Only a missed goal exits with `1`, so a pipeline can tell a weak stack from a
broken file, and only a difference from the plan or state exits with `3`. A
value the plan doesn't know yet is listed, and never changes the exit code. A missed goal still writes the report. A report that cannot be
written, or that would replace the stack file, exits with `2`.

With `--vary`, `0` means at least one run meets the goal and `1` that none does.
`--save` of values that miss the goal saves nothing and exits with `1`.
`explain` and `init` exit with `0`, or `2` when what they were given can't be
used.

### 6.9 Checking the Terraform plan

Fail the pipeline when `stack.yaml` no longer matches the infrastructure you are
about to deploy.

#### About checking the plan

A run is only as good as its stack file. If someone changes a health check in
the Terraform and not in `stack.yaml`, every run after that tests a stack you
no longer have.

`--plan` compares `stack.yaml` with the Terraform plan before it runs anything.
Each setting that Terraform also holds, such as the health check interval or
the number of targets, must have the same value in both. If one differs,
`loadbeam` names it, says where each value came from, and exits with `3`
without running the stack. If they match, the run goes ahead as usual.

The check reads the plan only. It calls no AWS API, needs no credentials, and
changes nothing.

#### Before you start

The check can only compare values that the plan already knows. Your Terraform
may need a few changes before it gives a useful result:

- **Tag the stack.** Mark its load balancers, and its accelerator if it has
  one, as Marking the stack in your Terraform describes.
- **Set the compared values from something the plan knows.** A setting such as
  the health check interval or the instance type can come from a literal, a
  variable, a local, a data source or another module's output: Terraform
  resolves all of these during `plan`. It can't come from a resource that the
  same apply creates, such as an `aws_ssm_parameter` added in the same change.
  Its value is unknown until apply, so the plan can't check it.
- **Don't delay data sources.** A data source that has `depends_on` on a
  resource with pending changes, or whose arguments use a value that is unknown
  until apply, is read during apply instead of during `plan`. Remove the
  `depends_on`, or pass the value as a variable.
- **Keep the stack's resources in one module.** `loadbeam` follows references
  within the module that holds the tagged load balancer, not into others. A
  listener or target group that comes from another module is listed as not
  found.
- **Let the plan see your subnets, to check zones.** A plan holds subnet IDs,
  not their zones. `loadbeam` reads each subnet's zone from the subnet itself,
  when the Terraform creates it (`aws_subnet`) or reads it
  (`data "aws_subnet"`), or takes the zones the Auto Scaling group names in
  `availability_zones`. Subnet IDs passed in as variables say nothing about
  zones, so `stack.regions`' zones are then listed as not compared, and targets
  per zone are checked as the total over the file's zones.
- **Use version 6 or later of the AWS provider.** It writes each resource's
  region into the plan, which is how `loadbeam` tells the regions apart.
  Terraform and OpenTofu both work.

A value that is still unknown doesn't fail the check. It is listed with where
it comes from, and Checking after apply covers it.

#### Marking the stack in your Terraform

A Terraform configuration often holds more than one load balancer. Mark the
ones the stack file describes with the tag `loadbeam = "stack"`, in each
resource's own `tags`. Tags from the provider's `default_tags` are only known
after apply, so the plan can't see them:

- the load balancer in each region of the stack (`aws_lb`), and
- with `stack.entry: accelerator`, the accelerator
  (`aws_globalaccelerator_accelerator`).

```hcl
resource "aws_lb" "web" {
  name               = "web"
  load_balancer_type = "application"
  subnets            = var.subnet_ids

  tags = {
    loadbeam = "stack"
  }
}
```

`loadbeam` finds the rest from these through the plan's references: the
listener and its target group, the Auto Scaling group or instances behind it,
the scaling policy, and the Route 53 records and health checks that point to
the load balancer. Nothing else needs a tag.

A file exported from the simulator already has the tags.

#### Checking a plan

1. Save the plan as JSON:

   ```sh
   terraform plan -out tfplan
   terraform show -json tfplan > plan.json
   ```

2. Run the stack with the plan:

   ```sh
   npx loadbeam run --plan plan.json
   ```

3. Read the first lines. When the file and the plan agree:

   ```text
   stack.yaml matches the Terraform plan: 14 settings compared.
   Goal: recover within 90 s, and keep 99.9% availability.
   ...
   ```

   When they don't:

   ```text
   stack.yaml does not match the Terraform plan: 2 of 17 settings differ.
     stack.interval         30 in stack.yaml, 10 in the plan
                            aws_lb_target_group.web, health_check.interval
     stack.targetsPerZone   8 in stack.yaml, 7 in the plan
                            aws_autoscaling_group.web, min_size 21 over 3 zones
   Change stack.yaml or the Terraform so that they agree.
   ```

   The stack is not run, and the exit code is `3`.

To bring the file in line with the plan, use `--set` with the plan's values to
see what they do, then `--save` the ones you keep. See 6.5 Overriding a
setting.

#### What is compared

| Setting | In the plan |
|---|---|
| `stack.regions` | The region of each tagged load balancer, and the zones its targets' subnets are in, read from the subnets |
| `stack.balancer` | `aws_lb`: `load_balancer_type` |
| `stack.entry` | A tagged accelerator, or the routing policy of the Route 53 records that point to the load balancers |
| `stack.targetsPerZone` | The Auto Scaling group's `min_size`, or the number of instances attached, over the zones, or over the file's zones when the plan can't say |
| `stack.scaling`, `stack.maxPerZone` | An Auto Scaling group, and its `max_size` over the zones |
| `stack.instanceType` | The launch template's or instance's `instance_type` |
| `stack.cpuTarget` | The scaling policy's `target_value` |
| `stack.boot` | The Auto Scaling group's `default_instance_warmup` |
| `stack.healthCheckType` | The Auto Scaling group's `health_check_type` |
| `stack.certificate` | The `aws_acm_certificate` the listener uses: imported when it has a `certificate_body`, else issued by ACM. A certificate ARN from a variable, a literal or a data source can't say which, so it is listed as not compared |
| `stack.interval`, `stack.timeout`, `stack.unhealthy` | The target group's `health_check` block |
| `stack.algorithm`, `stack.crossZone` | The target group's algorithm and cross-zone setting |
| `stack.routingPercent`, `stack.dnsPercent` | The target group's `target_group_health` block |
| `stack.recordInterval`, `stack.recordFailures` | The Route 53 health check's `request_interval` and `failure_threshold` |
| `stack.ttl` | The Route 53 record's `ttl` |

`stack.capacity`, `load`, `goal` and `failures` are not in Terraform, so they
are never compared. With more than one region, each region's settings are
compared on their own, and a difference names its region, such as
`stack.interval (us-west-2)`. A region in the plan but not in the file, or in
the file but not the plan, is a difference too.

#### Data sources and module outputs

A value that comes from a data source or another module's output is compared
like any other. Terraform reads data sources and works out module outputs during
`plan`, so the plan holds their values. `loadbeam` follows the plan's references
to them, and a difference names the resource where the value is used:

```text
  stack.instanceType     m7g.large in stack.yaml, c7g.large in the plan
                         aws_launch_template.web, instance_type
                         from data.aws_ssm_parameter.instance_type
```

#### Values the plan doesn't know yet

A value that comes from a resource the same apply creates is only known after
`terraform apply`. `loadbeam` can't compare it yet, so it lists the setting
with where its value comes from, and carries on. These never change the exit
code:

```text
stack.yaml matches the Terraform plan: 12 settings compared.
Not compared, known only after apply:
  stack.instanceType   aws_launch_template.web, instance_type
                       from aws_ssm_parameter.instance_type, created in this plan
Check these after apply with --state.
```

To compare it in the pull request instead, set it from something the plan
knows, as Before you start describes.

#### Checking after apply

After `terraform apply`, the state holds every value. Compare `stack.yaml` with
it to check what the plan couldn't:

```sh
terraform show -json > state.json
npx loadbeam run --state state.json
```

`--state` compares the same settings, in the same way, and exits with `3` on a
difference. It also catches a change that reached the state some other way,
such as an apply from a laptop. Run it in the job that applies, after the
apply, so a deployed stack that no longer matches its file fails that job.

A setting the plan doesn't hold at all, such as a target group with no
`target_group_health` block, is compared with AWS's default, as the simulator
uses it. A record that aliases the load balancer is compared with the load
balancer's own TTL, 60 s.

Some things in a plan have no setting in a stack file. They are listed as not
compared, and never change the exit code:

- a routing policy other than failover or latency, such as weighted;
- a `minimum_healthy_targets_count` other than 1, which the simulator uses;
- a second target group behind the same load balancer: only the first is
  compared.

#### When the plan can't be used

These exit with `2`, like any other file that can't be used:

- The file is not a Terraform plan in JSON.
- No load balancer has the tag `loadbeam = "stack"`.
- Two tagged load balancers are in the same region, or two accelerators are
  tagged.
- A tagged load balancer has no region in the plan, because the AWS provider is
  older than version 6.
- `--plan` is given a state, or `--state` a plan.
- `--plan` or `--state` is given with `--set`, `--vary` or `--save`. Those
  test or save values that are in neither the file nor the plan, so check the
  plan in its own run.
- `--plan` and `--state` are given together.

#### In a pipeline

Run `terraform plan` before `loadbeam`, in the same job:

```yaml
      - run: terraform init -input=false
      - run: terraform plan -input=false -out tfplan
      - run: terraform show -json tfplan > plan.json
      - uses: Loadbeam/sim.LoadBeam@v0.14.0
        with:
          plan: plan.json
```

And after the apply, in the job that deploys:

```yaml
      - run: terraform apply -input=false tfplan
      - run: terraform show -json > state.json
      - uses: Loadbeam/sim.LoadBeam@v0.14.0
        with:
          state: state.json
```

With `--summary`, the table lists the differences first, then the settings
not compared and why. With `--json`, they are in `terraform.differences`, each with the
setting, both values, and the resource and attribute they came from, and the
settings not compared are in `terraform.notCompared`. When the file differs,
`passed` is `null`, because nothing was run.

### 6.10 CI/CD pipelines

Add one step to the pipeline you already have. It reads `stack.yaml` from the
repository, fails the job when the stack misses the goal (exit code `1`), and
leaves the results and the report with the build. Pin the release, so results
only change when you choose to upgrade. To fail the job when `stack.yaml` no
longer matches your Terraform, add the plan: see 6.9 Checking the Terraform
plan.

#### GitHub Actions

The action in Loadbeam's own repository fails the step when the goal is missed,
adds a table of results to the job summary, and with `report: true` uploads the
report as the run's `loadbeam-report` artifact. Add this as
`.github/workflows/resilience.yml`:

```yaml
name: Resilience

on: pull_request

permissions:
  contents: read

jobs:
  loadbeam:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
        with:
          persist-credentials: false
      - uses: Loadbeam/sim.LoadBeam@v0.13.0
        with:
          stack: stack.yaml
          report: true
```

| Input | Required | Means |
|---|---|---|
| `stack` | Yes | The path to the stack file |
| `report` | No | `true` uploads the HTML report as an artifact, even when the goal is missed |
| `plan` | No | A Terraform plan from `terraform show -json`. The step first checks the stack file against it, and fails with exit code `3` on a difference |
| `state` | No | The same, for the state after `terraform apply`. Give `plan` or `state`, not both |
| `report-name` | No | The artifact's name, `loadbeam-report` by default. Each run of the action in a workflow run needs its own, such as one per matrix job |
| `version` | When pinned to a commit | The `loadbeam` release to run, such as `0.13.0` |

Pinned to a release, the action runs the `loadbeam` published with it, so the
engine cannot change under a pinned workflow. Pinned to a commit, it needs
`version`. To get each new release as its own pull request, add
`.github/dependabot.yml`:

```yaml
version: 2
updates:
  - package-ecosystem: github-actions
    directory: /
    schedule:
      interval: weekly
```

#### GitLab CI

```yaml
# .gitlab-ci.yml
loadbeam:
  image: node:24
  script:
    - npx --yes loadbeam@0.13.0 run --report report.html
  artifacts:
    when: always
    paths:
      - report.html
```

#### Jenkins

A declarative pipeline, with the Docker Pipeline plugin for the Node.js image:

```groovy
// Jenkinsfile
pipeline {
  agent { docker { image 'node:24' } }
  // npm needs a cache it can write, whatever user the agent runs as.
  environment { npm_config_cache = "${WORKSPACE}/.npm" }
  stages {
    stage('Loadbeam') {
      steps {
        sh 'npx --yes loadbeam@0.13.0 run --report report.html'
      }
      post {
        always {
          archiveArtifacts artifacts: 'report.html', allowEmptyArchive: true
        }
      }
    }
  }
}
```

#### Any other runner

Any runner with Node.js 22.13 or newer runs the same command. The job fails on
exit code `1`, `2` or `3`, like any other check, and `--summary` or `--report` write
results for the build to keep.

```sh
npx --yes loadbeam@0.13.0 run --report report.html
```

### 6.11 Coding agents

Agents that can run commands, such as Claude Code or GitHub Copilot's agent,
use the command line as it is. A server for agents without a shell is planned
(section 12).

An agent tunes a stack the way an engineer does: read what a setting means,
try values, compare the results and keep the best. `--json` gives it every
number and the setting behind each event, and exit code `2` comes with a
message that names the setting and the values it takes. Results are
deterministic, so a change in the output always comes from a change in the
values. Nothing asks a question unless both ends are a terminal. To set one up,
add this to its instructions:

```markdown
To check the stack, run `npx loadbeam run --json`.
It passes when `passed` is true. For each failure with `met: false`, read
`events[].setting` to find the setting behind the problem, and
`npx loadbeam explain <setting> --json` for the values it takes. Compare
values with `--vary <setting>=<values> --json`, and keep the best run with
`--save best`. It saves only values that meet the goal.
```

### 6.12 Upgrades

Files live in people's repositories, so an upgrade must never make them export
again and lose their history. A file names its shape, `apiVersion:
loadbeam/v1`, apart from `engine`, which says which simulator its
results were checked on:

- **A new engine** never refuses a file. The warning says the results may
  differ and to set `engine` to the new number once they look right, a one-line
  change. When an engine changes results, the warning also says what changed.
- **A new setting** is optional in files: a file without it runs with the
  default, and a warning names the setting and the value to add. A file that
  has it needs a `loadbeam` that knows it, so pin a version at least as new as
  the one that wrote the file. For example, a file that leaves `stack.capacity`
  commented out needs 0.13.0 or later.
- **A renamed or removed setting** gets a new `apiVersion`. The older one keeps
  running, with a warning that names the new field and the release that will
  stop reading the old one, at least three minor releases and six months later.
  `loadbeam migrate` rewrites the file in place, keeping its values and
  comments, so the change is an ordinary diff.
- **Warnings never change the exit code.** They go to standard error, the job
  summary, and `warnings` in `--json`.
- **A later `apiVersion`** than the command knows stops the run and says it
  needs a newer `loadbeam`.

The engine changelog, defaults for new settings, warnings in `--json` and
`migrate` are built with the first change that needs them.

### 6.13 When a file is refused

The file is read as YAML 1.2, so words such as `off` stay words, and checked as
strictly as a share link, because a typo that is quietly ignored would test a
different stack. An unknown field, a repeated key, an alias, a merge, a tag, an
older YAML version, a file over 64 KB or a value out of range stops the run with
exit code `2`, and the message names the field and what it must be:

```text
stack.yaml is not valid: stack.interval must be a number from 5 to 60.
```

Settings that contradict each other are refused the same way, with the rule
they break, the limit and why:

```text
stack.yaml is not valid: stack.maxPerZone is 5000, but a stack has at most 10,000 targets, so with 9 zones it can be at most 1111.
```

The simulator's form never lets a stack break these rules, so the reader
names each one: targets and the auto scaling maximum against 10,000 targets
across the zones, a maximum below the targets, a health check timeout as long
as its interval, an algorithm the load balancer doesn't have, an entry point
for another number of regions, DNS failover below routing failover or behind
Global Accelerator, and an instance type a region doesn't offer, with the
closest one every region does. Share links get the same messages.

Custom failures cannot be run from a file, because the simulator builds them
from two stacks.

The command is one readable file with the engine and its YAML parser inside, and
no other dependencies.

## 7. Acceptance tests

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
| 15 | Imported certificate expires, two healthy regions | Every request fails in both; no failover event |
| 16 | Same as 15 with an ACM-issued certificate | Reported as unable to happen; goal met |
| 17 | Suggested fix applied to a missed failure | That failure meets the goal at full sample size |
| 18 | Hostile values exported as Terraform | They stay inside their strings or are refused; every example, with and without auto scaling, passes terraform fmt and validate |
| 19 | Keyboard only: start, run, tune, restore an attempt, finish | Completes |
| 20 | One ALB processing 1.08 GB an hour for 30 days | $22.42, as in AWS's own pricing example |
| 21 | Only the health check interval changes | Both totals stay the same |
| 22 | Suggested fix applied | The total changes by the amount the suggestion showed |
| 23 | Report viewed, then downloaded | It shows inside Finish with its own styles and no blocked content; its totals equal the cockpit's, it loads nothing from outside, and names containing HTML appear as text |
| 24 | First visit, keyboard only: the tour from the welcome to Download report | Completes; nothing the visitor set or ran changes, and a shared link opens without it |

## 8. Engineering

| Concern | Decision |
|---|---|
| Stack | TypeScript (strict), React, Vite, Canvas charts |
| Runtime / packages | Node 24 LTS, pnpm with a frozen lockfile |
| Tests | Vitest for the engine, Playwright for the UI |
| Hosting | Cloudflare Workers Static Assets, no Worker script |
| Runtime dependencies | React, and `yaml` for the command line and Export for CI: a strict YAML 1.2 parser with no dependencies of its own, loaded only when used. Anything more needs a written reason |

```text
packages/engine/src/
  engine/       simulation, no imports from the interface
  vendors/      one profile per product: defaults, sources, dates, labels
  scenarios/    examples, share links and Terraform export
  cost/         monthly bills from AWS prices
packages/cockpit/  what the simulator and the command line share: the
                   stack state, verdicts and their words, drawings, report
packages/ui/       what both sites share: fonts, theme, logo, brand marks,
                   the page-not-found terminal
packages/cli/      the command line, published to npm as loadbeam
apps/site/         loadbeam.io: the landing page, /cli/ and the docs
apps/sim/          sim.loadbeam.io: the simulator, and prototype/, the
                   agreed design, for reference only
tests/             acceptance tests, numbered as in section 7
scripts/           joins both builds, stamps the version, reads AWS prices
```

**Security:** content security policy of `default-src 'none'` with only our own
scripts, styles, images, worker and frames allowed, and `connect-src 'none'`. No
inline scripts. The one exception is the blank page the report shows in, which
allows inline styles and embedded fonts, no scripts, and only our own pages may
frame it. A report file, from Finish or the command line, carries the same
policy in its own page. Dependencies and GitHub Actions are pinned. CI runs gitleaks, pinned by
version and checksum, over the whole history, and a security workflow: CodeQL on
the TypeScript and the workflows, zizmor on the workflows, and a dependency
review that fails a pull request adding a moderate or worse vulnerability.
CodeQL leaves out `apps/sim/prototype/`, which never ships. A pull request with a new
CodeQL alert of medium or worse does not merge. An alert is fixed, or dismissed
with a reason that names the check or test showing it cannot happen.

**Checks by what changed.** A pull request runs lint, types, unit tests and the
build every time, and the rest by the files it touches (`scripts/changes.mjs`):
the site's browser tests for `apps/site`, `SPEC.md` or its diagrams; the
simulator's for `apps/sim`; the command line's build and run for
`packages/cli` or `action.yml`; and Terraform export for the engine. The
command line and the engine also run two Terraform jobs, as a user's pipeline
would. Terraform pipeline plans each fixture stack with real Terraform and
checks it with `loadbeam run --plan`: a matching stack passes and a drifted
one exits 3 (`scripts/terraform-pipeline.sh`). Terraform apply applies the
failover stack against the AWS emulator, from AWS's package pinned by version
and SHA-256, and checks the state with `--state`: the matching file passes,
and a wrong zone count and a changed health check exit 3
(`scripts/terraform-apply.sh`). A change to
a package checks everything that uses it, and a change to CI, scripts, fixtures
or shared configuration checks everything. Lighthouse runs whenever browser
tests do. A push to `main` is judged the same way, by the commits it adds.
Each check is a job of its own,
so a failure names what broke, and the browser tests and Lighthouse use the one
build that deploys rather than building again. A last job, Checks, passes when
every other job passed or was skipped, and is the one check `main` requires.

**Budgets, enforced in CI:** under 150 KB of gzipped JavaScript to open any page,
Lighthouse performance 95+, the speeds in section 4.4, and no main-thread task
over 50 ms while simulating. Parts that not everyone needs, such as the report,
Terraform export, another vendor or another layer, load when first used, and each
stays under 50 KB.

## 9. Release and deployment

1. Work happens on a branch, in Conventional Commits.
2. The repository owner reviews locally with `pnpm install` and `pnpm preview`.
3. The owner approves by merging the pull request, which starts the release.
4. GitHub Actions runs the checks the change needs, then semantic-release tags the version
   and the same workflow deploys that exact build, adding only the version
   number. Each site deploys only when its files, or the code it is built from,
   changed.

A version is released for changes to the engine, the simulator or the command
line. A commit scoped `site`, such as `feat(site): add a page`, changes only
`loadbeam.io` and releases nothing. The merged commit takes the pull request's
title, so a check fails a pull request that changes only the site and would
release without that scope, and one that uses the scope for more than the site.

Addresses that moved answer with a permanent redirect: `sim.loadbeam.io/docs/`
and `/cli/` go to the same paths on `loadbeam.io`, and `sim.loadbeam.io/` goes
to `/app/`.

Each site deploys from its own build: `loadbeam.io` from `apps/site` on a
merge that changes the site, `sim.loadbeam.io` from `apps/sim` on a merge that
changes the simulator. A change to a shared package or to CI deploys both. Links
between the two sites name the other site in full.

A `v0.0.0` tag is seeded so the first feature release is `v0.1.0`. Tagging stays
switched off until phase 4 so that earlier phases do not use up version numbers;
until then, merges deploy without a tag. semantic-release stays on 25.x because
26 requires Node 26.

The Cloudflare token is stored only as a GitHub secret, scoped to this
deployment.

Each release also publishes the command line (section 6) to npm as `loadbeam`,
with provenance, through npm's trusted publishing: no npm token is stored.

**Rollback:** redeploy the previous version from Cloudflare.

## 10. Phases

The first release, `v0.1.0`, was built in four phases. Each ended with a local
review.

1. **Foundation:** Claude Code rules, CI, security headers, empty page live.
2. **Engine:** simulation, four AWS profiles, acceptance tests 1 to 11 and 13
   to 17.
3. **Interface:** the cockpit, Terraform export, share links, HTML report,
   tests 12 and 18 to 23.
4. **Hardening:** performance, accessibility, security review, `v0.1.0`.

## 11. Decisions

| Decision | Outcome |
|---|---|
| Visibility and licence | Decided: public, so engineers can check and correct vendor rules. FSL-1.1-ALv2 from 2026-12-22: free to use, change and use at work, but not to sell or offer as a competing product or service. Each release also becomes Apache-2.0 two years after it is made available. Earlier releases stay Apache-2.0 |
| `loadbeam.io` DNS | Decided: managed by Cloudflare |
| Site and simulator | Decided 2026-12-29: two sites, `loadbeam.io` for the landing page, the command line page and the docs, `sim.loadbeam.io` for the simulator, built from one repository. One repository because the docs are built from this file and the landing page's figures from the engine, so both change in the same pull request as the code they describe. Each site deploys on its own, and the site releases no version |
| Interface | Decided: one-screen cockpit, Current against Proposed |
| Cost | Decided: from the first release, from AWS's public price list, with a link to the AWS Pricing Calculator |
| First vendor | Decided: AWS, with the full stack finished before any other vendor |
| Roadmap order | Decided: AWS end to end, then the edge and appliances, then the worst days, then other clouds (section 12) |

## 12. Roadmap

Loadbeam grows in stages. Each stage adds a layer or a kind of failure to the same
outage, until one failure runs through the whole stack. Stage 1 is open to try,
and stage 2 is next. Each stage keeps the rules in section 3: every behaviour has a
source, or it is labelled approximated. Contents may change; the order should not.

Stages are not release numbers. Each merge that changes the engine, the
simulator or the command line makes a release (section 9), so a stage spans many
releases, and the version shown in the simulator counts releases, not stages.

| Stage | Status | Adds | New to the engine |
|---|---|---|---|
| 1. Network | Open to try | Route 53, Global Accelerator, ALB, NLB, certificates, and an EC2 Auto Scaling group | This specification, with capacity that changes during a run |
| 2. Compute | Next | EC2, ECS, EKS, Fargate and Lambda, with more scaling policies, startup time and queues | Scaling for each compute service, building on stage 1's Auto Scaling group |
| 3. Storage | Later | RDS, Aurora, DynamoDB and ElastiCache, with connection limits, replicas and failover | Calls from one layer to the next, with timeouts and simple retries; finding the bottleneck |
| 4. Edge and appliances | Later | CloudFront, AWS WAF, firewalls and load balancer appliances, then hybrid | Filtering and stateful inspection stages, appliance pairs, links to a data centre |
| 5. The worst days | Later | DDoS and other attacks, retry storms, security groups, several failures at once | A hostile client group, combined failures |
| 6. Multi-cloud | Later | Other cloud providers, each end to end, then stacks that span two | Vendor profiles per layer, several clouds in one topology |

Stages 1 to 3 finish AWS end to end, before any other vendor.

**Why this order.** One complete stack shows where an outage really ends, which no
number of load balancers can. The edge follows, because it is what an attack meets
first. The worst days come after both: an attack or a retry storm does its damage
in the layers behind the load balancer, and the defences must exist to be tested.
Other clouds come once every layer is proven, so that each adds vendor rules and
not new machinery. Each stage can be used as soon as it is released.

Vendors for stages 4 and 6 are chosen when each stage starts. NGINX,
HAProxy and Envoy are not scheduled, and can be added when users ask.

Appliance and edge vendors publish less about internal behaviour than the clouds
do, so more of stage 4 is likely to be approximated.

**A command line, ahead of stage 2.** Section 6. An MCP server built on it,
so that AI agents can run the same simulations as tools, is planned next.

**Parked for stage 2.** Four ALB and Auto Scaling settings that AWS documents but
Loadbeam does not offer yet: the weighted random algorithm with automatic target weights
(anomaly mitigation), a tunable healthy threshold count (Loadbeam uses the default,
5), slow start, and the Auto Scaling health check grace period (Loadbeam uses 300 s,
the console default).

## Sources

- ALB health checks: https://docs.aws.amazon.com/elasticloadbalancing/latest/application/target-group-health-checks.html
- ALB attributes: https://docs.aws.amazon.com/elasticloadbalancing/latest/application/edit-target-group-attributes.html
- Route 53 record choice: https://docs.aws.amazon.com/Route53/latest/DeveloperGuide/health-checks-how-route-53-chooses-records.html
- Global Accelerator failover: https://docs.aws.amazon.com/global-accelerator/latest/dg/about-endpoints-endpoint-weights.unhealthy-endpoints.html
- NLB flow hash: https://docs.aws.amazon.com/elasticloadbalancing/latest/network/introduction.html
- NLB health checks: https://docs.aws.amazon.com/elasticloadbalancing/latest/network/target-group-health-checks.html
- Route 53 health: https://docs.aws.amazon.com/Route53/latest/DeveloperGuide/dns-failover-determining-health-of-endpoints.html
- Route 53 thresholds: https://docs.aws.amazon.com/Route53/latest/APIReference/API_HealthCheckConfig.html
- ACM managed renewal: https://docs.aws.amazon.com/acm/latest/userguide/managed-renewal.html
- ACM imported certificates: https://docs.aws.amazon.com/acm/latest/userguide/import-certificate.html
- DNS caching and TTL: https://docs.aws.amazon.com/prescriptive-guidance/latest/dynamodb-global-tables/route-53-request-routing.html
- Global Accelerator health: https://docs.aws.amazon.com/global-accelerator/latest/dg/about-endpoint-groups-health-check-options.html
- ALB target group health: https://docs.aws.amazon.com/elasticloadbalancing/latest/application/load-balancer-target-groups.html
- AWS price list files: https://docs.aws.amazon.com/awsaccountbilling/latest/aboutv2/using-the-aws-price-list-bulk-api-fetching-price-list-files-manually.html
- AWS price list accuracy: https://docs.aws.amazon.com/awsaccountbilling/latest/aboutv2/price-changes.html
- Load balancer pricing: https://aws.amazon.com/elasticloadbalancing/pricing/
- Global Accelerator pricing: https://aws.amazon.com/global-accelerator/pricing/
- Route 53 pricing: https://aws.amazon.com/route53/pricing/
- Chrome system requirements: https://support.google.com/chrome/a/answer/7100626
- Safari 17.5 release notes: https://developer.apple.com/documentation/safari-release-notes/safari-17_5-release-notes
- Coastlines, public domain: https://www.naturalearthdata.com/about/terms-of-use/
- Coastlines as TopoJSON: https://github.com/topojson/world-atlas
