import { useSyncExternalStore } from "react";
import { currentTheme, onThemeChange, setTheme } from "../theme.ts";
import cockpitDark from "./cockpit-dark.webp";
import cockpitLight from "./cockpit-light.webp";
import { HeroFlow } from "./HeroFlow.tsx";
import { Layers } from "./Layers.tsx";
import { TuneDemo } from "./TuneDemo.tsx";

const REPOSITORY = "https://github.com/mrkandoth/sim.LoadBeam";
const DOCS = "/docs/";
const LINKEDIN = "https://ca.linkedin.com/in/mrudul-kandoth";
const ISSUES = `${REPOSITORY}/issues/new`;
const CERTIFICATE_SOURCE =
  "https://docs.aws.amazon.com/Route53/latest/DeveloperGuide/dns-failover-determining-health-of-endpoints.html";

const STEPS = [
  [
    "Describe",
    "Enter the stack you run today and the one you are considering. Paste Terraform if you have it.",
  ],
  [
    "Run",
    "The same failure hits both at your peak traffic. Watch who gets errors, and for how long.",
  ],
  [
    "Tune",
    "Drag a setting and the outage changes shape. Every other failure is rechecked as you go.",
  ],
  [
    "Finish",
    "Leave with the list of changes, what still misses your goal, and a link that replays it.",
  ],
] as const;

const ROADMAP = [
  {
    title: "AWS, end to end",
    goal: "Follow one outage from the first request to the database, and name the bottleneck.",
    releases: [
      [
        "v0.1",
        "The front door",
        "Route 53, Global Accelerator, ALB, NLB and certificates",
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
        "Azure, Google Cloud and Cloudflare",
        "Each one end to end, then stacks that span several clouds",
      ],
    ],
  },
  {
    title: "Edge and appliances",
    goal: "Add the hardware and networks in front of the cloud.",
    releases: [
      [
        "v0.6",
        "Akamai, Palo Alto and F5",
        "Firewalls, appliance pairs and links to your own data centre",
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
    "You have run load balancers, Kubernetes or databases at scale and know what they really do under stress.",
  ],
  [
    "Code and design",
    "TypeScript, simulation, canvas, accessibility. The specification says exactly what done means.",
  ],
] as const;

/** Enough marks to fill a wide screen at both ends of the scroll. */
const BEATS = Array.from({ length: 44 }, (_, index) => `beat-${index}`);

function LinkedIn() {
  return (
    <a className="social" href={LINKEDIN}>
      <i aria-hidden="true" />
      <span className="hidden">LinkedIn</span>
    </a>
  );
}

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
            <p>
              Loadbeam is an outage simulator for your whole infrastructure
              stack. Kill a region, see who gets errors and for how long, and
              find what breaks next. We start where traffic comes in: the load
              balancer.
            </p>
          </div>
          <HeroFlow />
        </section>

        <section className="band split" aria-labelledby="tune-title">
          <div className="prose">
            <h2 id="tune-title">How long you are down is a number you chose</h2>
            <p>
              Or one that was chosen for you. When a server dies, people get
              errors until enough health checks have failed. When a region dies,
              add the time their devices remember the old address.
            </p>
            <p>
              Do that sum before the day you need it. Drag the setting and watch
              the outage shrink.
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
              An expired certificate does this. Browsers refuse to connect, but{" "}
              <a href={CERTIFICATE_SOURCE}>
                Route 53 health checks do not validate certificates
              </a>
              , so nothing fails over and your second region sits idle. This is
              the kind of thing you want to learn from a simulator.
            </p>
          </div>
        </section>

        <Layers />

        <section className="band cockpit" aria-labelledby="cockpit-title">
          <h2 id="cockpit-title">One screen, from question to answer</h2>
          <figure>
            <img
              src={dark ? cockpitDark : cockpitLight}
              width={2000}
              height={1125}
              loading="lazy"
              decoding="async"
              alt="The cockpit. Two stacks are compared on the left, live traffic for both runs through the middle, six failures are scored on the right, and a timeline along the bottom shows the proposed stack recovering in 27 seconds against a goal of 60."
            />
            <figcaption>
              Working design prototype of the first layer, load balancing. Its
              numbers come from a simplified model. The real engine is being
              built now.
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

        <section className="band split grounds" aria-labelledby="trust-title">
          <h2 id="trust-title">Built to be checked, not believed</h2>
          <div className="proof">
            <p>
              <strong>Every rule has a source.</strong> Vendor behaviour links
              to the vendor&rsquo;s own page. Where the docs are silent, the
              simulator says &ldquo;approximated&rdquo;.
            </p>
            <p>
              <strong>Your stack never leaves your browser.</strong> There is no
              server, no account and no tracking, and the page is not allowed to
              send anything out.
            </p>
            <p>
              <strong>It shows behaviour, not prophecy.</strong> You learn how a
              design reacts and why. It will not promise an exact millisecond.
            </p>
            <p>
              <strong>It is open source.</strong> Found a wrong default? Send
              the page that proves it.
            </p>
          </div>
        </section>

        <section className="band" aria-labelledby="road-title">
          <h2 id="road-title">One cloud, top to bottom. Then the next.</h2>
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
                        {version === "v0.1" && ", building now"}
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
              The design is settled and the engine is next. This is the best
              moment to shape it.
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
              <LinkedIn />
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
        <LinkedIn />
      </footer>
    </>
  );
}
