import {
  GITHUB_BLACK,
  GITHUB_WHITE,
  LINKEDIN_BLUE,
  LINKEDIN_WHITE,
  X_BLACK,
  X_WHITE,
} from "@loadbeam/ui/brands.ts";
import { Logo } from "@loadbeam/ui/Logo.tsx";
import { currentTheme, onThemeChange, setTheme } from "@loadbeam/ui/theme.ts";
import { useCallback, useEffect, useRef, useSyncExternalStore } from "react";
import { type Globe, startGlobe } from "../globe/globe.ts";
import { Cost } from "./Cost.tsx";
import { HeroCockpit } from "./HeroCockpit.tsx";
import { Layers } from "./Layers.tsx";
import { Proof } from "./Proof.tsx";
import { Roadmap } from "./Roadmap.tsx";
import { TuneDemo } from "./TuneDemo.tsx";

const REPOSITORY = "https://github.com/Loadbeam/sim.LoadBeam";
const DOCS = "/docs/";
// The simulator is on its own domain.
const SIMULATOR = "https://sim.loadbeam.io/app/";
const ISSUES = `${REPOSITORY}/issues/new`;
const DISCUSSIONS = "https://github.com/orgs/Loadbeam/discussions";
const LINKEDIN_PAGE = "https://www.linkedin.com/company/loadbeam";
const X_PAGE = "https://x.com/loadbeamio";
const CERTIFICATE_SOURCE =
  "https://docs.aws.amazon.com/Route53/latest/DeveloperGuide/dns-failover-determining-health-of-endpoints.html";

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

export function Landing() {
  const hero = useRef<HTMLElement>(null);
  const field = useRef<HTMLCanvasElement>(null);
  const words = useRef<HTMLDivElement>(null);
  const globe = useRef<Globe | null>(null);
  useEffect(() => {
    if (!hero.current || !field.current || !words.current) return;
    globe.current = startGlobe(field.current, hero.current, words.current);
    return () => globe.current?.destroy();
  }, []);
  const pauseGlobe = useCallback(
    (paused: boolean) => globe.current?.setPaused(paused),
    [],
  );
  const theme = useSyncExternalStore(onThemeChange, currentTheme);
  const dark = theme === "dark";

  return (
    <>
      <header className="top">
        <strong>
          <a className="logo" href="/">
            <Logo />
            Loadbeam
          </a>
        </strong>
        <div className="top-end">
          <nav aria-label="Main">
            <a href={DOCS}>Docs</a>
            <a href="/cli/">CLI</a>
            <a href="/blog/">Blog</a>
            <a href="#collaborate">Collaborate</a>
            <a className="brand" href={REPOSITORY}>
              <img
                className="mark-light"
                src={GITHUB_BLACK}
                alt=""
                width={20}
                height={20}
              />
              <img
                className="mark-dark"
                src={GITHUB_WHITE}
                alt=""
                width={20}
                height={20}
              />
              GitHub
            </a>
            <a className="solid" href={SIMULATOR} aria-label="Open simulator">
              <span className="wide">Open</span> <span>simulator</span>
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
        <section className="hero" aria-labelledby="hero-title" ref={hero}>
          <canvas
            className="hero-globe"
            ref={field}
            aria-hidden="true"
            tabIndex={-1}
          />
          <div className="hero-copy" ref={words}>
            <h1 id="hero-title">
              Break it here, <br />
              <span className="hero-quiet">not in production.</span>
            </h1>
            <p>
              Loadbeam is a <strong>source-available</strong> outage simulator
              for your whole infrastructure stack, across the network, compute
              and storage layers. Kill a region, watch the failover, find the
              bottleneck, and see what the fix costs.{" "}
              <strong className="free">Free forever.</strong>
            </p>
            <div className="actions hero-actions">
              <a className="solid" href={SIMULATOR}>
                Open the simulator
              </a>
              <a className="outline" href={DOCS}>
                Read the docs
              </a>
            </div>
          </div>
          <HeroCockpit
            theme={dark ? "dark" : "light"}
            onPausedChange={pauseGlobe}
          />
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

        <Cost />

        <Proof />

        <Roadmap />

        <section
          className="join"
          id="collaborate"
          aria-labelledby="collaborate-title"
        >
          <div className="band join-body">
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
              <a className="outline" href={DISCUSSIONS}>
                Suggest an idea
              </a>
              <a className="outline" href={DOCS}>
                Read the docs
              </a>
            </div>
          </div>
          {/* The name, set large and cut off by the footer. */}
          <p className="wordmark" aria-hidden="true">
            Loadbeam
          </p>
        </section>
      </main>

      <footer className="band">
        <p>
          Product names belong to their owners. Loadbeam is not affiliated with
          any vendor it simulates.
        </p>
        <ul className="social">
          <li>
            <a href={LINKEDIN_PAGE} aria-label="Loadbeam on LinkedIn">
              <img
                className="mark-light"
                src={LINKEDIN_BLUE}
                alt=""
                width={24}
                height={20}
                loading="lazy"
              />
              <img
                className="mark-dark"
                src={LINKEDIN_WHITE}
                alt=""
                width={22}
                height={20}
                loading="lazy"
              />
            </a>
          </li>
          <li>
            <a href={X_PAGE} aria-label="Loadbeam on X">
              <img
                className="mark-light"
                src={X_BLACK}
                alt=""
                width={20}
                height={20}
                loading="lazy"
              />
              <img
                className="mark-dark"
                src={X_WHITE}
                alt=""
                width={20}
                height={20}
                loading="lazy"
              />
            </a>
          </li>
        </ul>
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
