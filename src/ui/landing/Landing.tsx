import { useSyncExternalStore } from "react";
import { currentTheme, onThemeChange, setTheme } from "../theme.ts";
import { Cost } from "./Cost.tsx";
import cockpitDark from "./cockpit-dark.webp";
import cockpitLight from "./cockpit-light.webp";
import { HeroFlow } from "./HeroFlow.tsx";
import { Layers } from "./Layers.tsx";
import { TuneDemo } from "./TuneDemo.tsx";

const REPOSITORY = "https://github.com/mrkandoth/sim.LoadBeam";
const DOCS = "/docs/";
const SIMULATOR = "/app/";
const ISSUES = `${REPOSITORY}/issues/new`;
const CERTIFICATE_SOURCE =
  "https://docs.aws.amazon.com/Route53/latest/DeveloperGuide/dns-failover-determining-health-of-endpoints.html";

const STEPS = [
  [
    "Describe",
    "Define the stack you run today and the one you propose, or start from an example. Terraform import is coming.",
  ],
  [
    "Run",
    "Tick the failures to test. Each one hits both stacks at peak load, one after another.",
  ],
  [
    "Tune",
    "Change an interval, a threshold or a TTL and run again. The last outage stays as an outline, so you see what it bought.",
  ],
  [
    "Finish",
    "Download a report with every result, the config changes, and the cost line by line with links to check it at AWS.",
  ],
] as const;

const ROADMAP = [
  {
    title: "AWS, end to end",
    goal: "Trace one outage from DNS to the database, and name the bottleneck.",
    releases: [
      [
        "v0.1",
        "Network",
        "Route 53, Global Accelerator, ALB, NLB, certificates and monthly cost",
      ],
      [
        "v0.2",
        "Compute",
        "EC2 and Kubernetes on EKS: scaling, startup time and queues",
      ],
      [
        "v0.3",
        "Storage",
        "Databases and caches: connection limits, replicas and failover",
      ],
    ],
  },
  {
    title: "The worst days on AWS",
    goal: "Break the complete stack the way real incidents do.",
    releases: [
      [
        "v0.4",
        "Attacks and pile-ups",
        "Attack traffic, AWS WAF, retry storms, security groups and several failures at once",
      ],
    ],
  },
  {
    title: "More clouds",
    goal: "Run the same outage on another provider and compare.",
    releases: [
      [
        "v0.5",
        "Other cloud providers",
        "Network, compute and storage on each, then multi-cloud stacks",
      ],
    ],
  },
  {
    title: "Edge and appliances",
    goal: "Add what sits between your users and the cloud.",
    releases: [
      [
        "v0.6",
        "CDNs, firewalls and appliances",
        "Stateful inspection, active/passive pairs and hybrid links to your data centre",
      ],
    ],
  },
] as const;

const ASKS = [
  [
    "Outages you can talk about",
    "A public postmortem or your own timeline. If the simulator cannot reproduce it, we fix the simulator.",
  ],
  [
    "Knowledge the docs leave out",
    "You have run networks, Kubernetes or databases at scale and know what they really do under stress.",
  ],
  [
    "Code and design",
    "TypeScript, simulation, canvas, accessibility. The specification says exactly what done means.",
  ],
] as const;

/** Enough marks to fill a wide screen at both ends of the scroll. */
const BEATS = Array.from({ length: 44 }, (_, index) => `beat-${index}`);

export function Landing({ version }: { version: string }) {
  const theme = useSyncExternalStore(onThemeChange, currentTheme);
  const dark = theme === "dark";

  return (
    <>
      <header className="top">
        <strong className="logo">
          <img src="/favicon.svg" alt="" width="28" height="28" />
          Loadbeam
        </strong>
        <div className="top-end">
          <nav aria-label="Main">
            <a href={DOCS}>Docs</a>
            <a href="#collaborate">Collaborate</a>
            <a className="solid" href={SIMULATOR} aria-label="Open simulator">
              Open <span className="wide">simulator</span>
            </a>
          </nav>
          <button
            type="button"
            role="switch"
            className="switch"
            aria-checked={dark}
            onClick={() => setTheme(dark ? "light" : "dark")}
          >
            Dark <i aria-hidden="true" />
          </button>
        </div>
      </header>

      <main>
        <section className="hero" aria-labelledby="hero-title">
          <div className="hero-copy">
            <h1 id="hero-title">
              Break it here, <br />
              not in production.
            </h1>
            <div>
              <p>
                Loadbeam is an outage simulator for your whole infrastructure
                stack. Kill a region, watch the failover, find the bottleneck,
                and see what the fix costs. The network layer works today.
                Compute and storage come next.
              </p>
              <a className="solid" href={SIMULATOR}>
                Open the simulator
              </a>
            </div>
          </div>
          <HeroFlow />
        </section>

        <section className="band split" aria-labelledby="tune-title">
          <div className="prose">
            <h2 id="tune-title">Your downtime is a config value</h2>
            <p>
              Or a default nobody changed. When a target dies, its requests fail
              until the unhealthy threshold trips. When a region dies behind
              DNS, add the record&rsquo;s TTL.
            </p>
            <p>
              Do that math before the incident. Drag the interval and watch the
              outage shrink.
            </p>
          </div>
          <TuneDemo />
        </section>

        <section className="blind" aria-labelledby="blind-title">
          <div className="band">
            <h2 id="blind-title">
              Every request failed. Every health check passed.
            </h2>
          </div>
          <div className="beats" aria-hidden="true">
            <div className="row">
              <span>Customers</span>
              <div className="track">
                {BEATS.map((beat) => (
                  <i key={beat}>✕</i>
                ))}
              </div>
            </div>
            <div className="row checks">
              <span>Route 53</span>
              <div className="track">
                {BEATS.map((beat) => (
                  <i key={beat}>✓</i>
                ))}
              </div>
            </div>
          </div>
          <div className="band">
            <p className="blind-copy">
              An expired TLS certificate does this. Clients abort the handshake,
              but{" "}
              <a href={CERTIFICATE_SOURCE}>
                Route 53 health checks do not validate certificates
              </a>
              , so nothing fails over and your second region sits idle.
            </p>
          </div>
        </section>

        <Layers />

        <section className="band cockpit" aria-labelledby="cockpit-title">
          <h2 id="cockpit-title">The cockpit: control your sim</h2>
          <figure>
            <img
              src={dark ? cockpitDark : cockpitLight}
              width={2000}
              height={1125}
              loading="lazy"
              decoding="async"
              alt="The cockpit. Two stacks are compared on the left. Live traffic for both runs through the middle, failing in red. Seven failures are scored on the right, above both monthly AWS bills. A timeline along the bottom shows the proposed stack recovering while today's stays down."
            />
            <figcaption>
              Two AWS stacks through the same outage, with every failure scored
              and both bills. <a href={SIMULATOR}>Run this one yourself</a>.
            </figcaption>
          </figure>
          <ol className="steps">
            {STEPS.map(([title, text]) => (
              <li key={title}>
                <h3>{title}</h3>
                <p>{text}</p>
              </li>
            ))}
          </ol>
        </section>

        <Cost />

        <section className="band split grounds" aria-labelledby="trust-title">
          <h2 id="trust-title">Built to be checked, not believed</h2>
          <div className="proof">
            <p>
              <strong>Every rule has a source.</strong> Vendor behaviour links
              to the vendor&rsquo;s own page. Where the docs are silent, the
              simulator says &ldquo;approximated&rdquo;.
            </p>
            <p>
              <strong>Your stack never leaves your browser.</strong> No backend,
              no account, no tracking, and the page&rsquo;s content security
              policy blocks every outbound request.
            </p>
            <p>
              <strong>It models behaviour, not your exact latency.</strong> You
              see how a config reacts and why. It will not predict your p99.
            </p>
            <p>
              <strong>It is open source.</strong> Found a wrong default? Send
              the page that proves it.
            </p>
          </div>
        </section>

        <section className="band" aria-labelledby="road-title">
          <h2 id="road-title">Our roadmap</h2>
          <ol className="road">
            {ROADMAP.map(({ title, goal, releases }, index) => (
              <li className="milestone" key={title}>
                <div>
                  <p className="milestone-number">Milestone {index + 1}</p>
                  <h3>{title}</h3>
                  <p>{goal}</p>
                </div>
                <ol className="releases">
                  {releases.map(([version, name, text]) => (
                    <li key={version}>
                      <span>
                        {version}
                        {version === "v0.1" && ", open to try"}
                      </span>
                      <h4>{name}</h4>
                      <p>{text}</p>
                    </li>
                  ))}
                </ol>
              </li>
            ))}
          </ol>
        </section>

        <section
          className="join"
          id="collaborate"
          aria-labelledby="collaborate-title"
        >
          <div className="band">
            <h2 id="collaborate-title">Help us get the numbers right</h2>
            <p className="lead">
              The network layer runs on real AWS defaults and prices. Break it
              with your own stack and tell us where it is wrong.
            </p>
            <ul>
              {ASKS.map(([title, text]) => (
                <li className="ask" key={title}>
                  <h3>{title}</h3>
                  <p>{text}</p>
                </li>
              ))}
            </ul>
            <div className="actions">
              <a className="solid" href={ISSUES}>
                Open a GitHub issue
              </a>
              <a className="outline" href={DOCS}>
                Read the docs
              </a>
            </div>
          </div>
        </section>
      </main>

      <footer className="band">
        <p>
          Version {version}. <a href={REPOSITORY}>Source code</a>, Apache-2.0.
        </p>
        <p>
          Product names belong to their owners. Loadbeam is not affiliated with
          any vendor it simulates.
        </p>
      </footer>
      <nav className="up-rail" aria-label="Back to the top">
        <a className="up" href="#top">
          <span>Back to the top</span>
          <svg viewBox="0 0 20 20" aria-hidden="true">
            <path d="M10 18V3M3 10l7-7 7 7" />
          </svg>
        </a>
      </nav>
    </>
  );
}
