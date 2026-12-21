import { useEffect, useState } from "react";
import { markOf } from "./brands.ts";
import { useMotion } from "./motion.ts";

const cloudflare = markOf("cloudflare");

const POINTS = [
  [
    "Your stack never leaves your browser.",
    "Cloudflare Workers serves static files once, and the simulator runs on your device. No backend, no API calls, no account, no tracking, and the page’s content security policy blocks every outbound request.",
  ],
  [
    "Every rule has a source.",
    "Vendor behaviour links to the vendor’s own page. Where the docs are silent, the simulator says “approximated”.",
  ],
  [
    "It models behaviour, not your exact latency.",
    "You see how a config reacts and why. It will not predict your p99.",
  ],
  [
    "It is open source, and free forever.",
    "Read every line. Found a wrong default? Send the page that proves it.",
  ],
] as const;

/** Where a request from the page would go, if anything let it out. */
const AWAY = [
  { name: "An API", what: "your stack", y: 52 },
  { name: "Analytics", what: "a page view", y: 112 },
  { name: "An account", what: "a sign-in", y: 172 },
] as const;

const TICKS = [
  "Runs on your device",
  "No API calls",
  "No tracking",
  "No account",
  "Open source, Apache-2.0",
] as const;

/**
 * Beats of 1.2 s. The page arrives, the simulation runs inside it, three
 * requests try to leave and are stopped, then a rule shows its source.
 */
const BEATS = 13;
const LAST = BEATS - 1;
/** The beat each request leaves on, and the beat its tick appears. */
const SENT = [3, 5, 7];
const TICKED = [2, 4, 6, 8, 11];
const pointAt = (beat: number) =>
  beat < 9 ? 0 : beat < 10 ? 1 : beat < 11 ? 2 : 3;

export function Proof() {
  const { place, paused, moving, toggle } = useMotion<HTMLDivElement>();
  const [beat, setBeat] = useState(LAST);
  useEffect(() => {
    if (!moving) return;
    setBeat(0);
    const timer = window.setInterval(
      () => setBeat((now) => (now + 1) % BEATS),
      1200,
    );
    return () => window.clearInterval(timer);
  }, [moving]);
  const on = (from: number) => (beat >= from ? " on" : "");

  return (
    <section className="band split grounds" aria-labelledby="trust-title">
      <div ref={place}>
        <h2 id="trust-title">Built to be checked, not believed</h2>
        <svg
          className={`device${moving ? " moving" : ""}`}
          viewBox="0 0 640 360"
          role="img"
          aria-label="Loadbeam's page arrives once as static files from Cloudflare Workers, and the simulation runs inside the browser on your device. Requests that try to leave for an API, analytics or an account are all stopped at the browser by the page's content security policy. Runs on your device, no API calls, no tracking, no account."
        >
          <g className={`arrive${on(0)}`}>
            <rect
              className="frame dashed"
              x="6"
              y="8"
              width="150"
              height="74"
            />
            {cloudflare ? (
              <image href={cloudflare} x="16" y="28" width="62" height="21" />
            ) : (
              <path
                className="cloud"
                d="M20 44h22a7 7 0 0 0 0-14 10 10 0 0 0-19-2 6.5 6.5 0 0 0-3 16z"
              />
            )}
            <text x={cloudflare ? 84 : 54} y={cloudflare ? 42 : 34}>
              {cloudflare ? "Workers" : "Cloudflare"}
            </text>
            {cloudflare ? null : (
              <text x="54" y="49">
                Workers
              </text>
            )}
            <text className="quiet" x="18" y="72">
              static files, once
            </text>
            <path className="wire" d="M156 45 H204" />
            <rect className="packet in" x="160" y="41" width="12" height="8" />
          </g>

          <rect className="frame" x="190" y="12" width="280" height="222" />
          <path className="frame fill" d="M170 234 H490 L478 248 H182 Z" />
          <text className="label" x="330" y="270" textAnchor="middle">
            Your device
          </text>

          <rect
            className="frame thin"
            x="204"
            y="26"
            width="252"
            height="194"
          />
          <rect className="bar" x="204" y="26" width="252" height="18" />
          <text className="url" x="214" y="39">
            sim.loadbeam.io/app
          </text>

          <g className={`inside${on(1)}`}>
            {[70, 96, 122].map((y, i) => (
              <g key={y}>
                <path
                  className={`stream s${i}`}
                  d={`M218 ${y} C270 ${y} 290 104 352 104`}
                />
                <path
                  className="dots"
                  d={`M218 ${y} C270 ${y} 290 104 352 104`}
                />
              </g>
            ))}
            <rect className="ink" x="352" y="66" width="5" height="76" />
            {[70, 88, 106, 124].map((y) => (
              <rect
                key={y}
                className="target"
                x="370"
                y={y}
                width="72"
                height="12"
              />
            ))}
            <text className="small" x="218" y="166">
              The simulation runs here
            </text>
          </g>

          <g className={`rule${on(9)}`}>
            <rect className="chip" x="214" y="178" width="232" height="34" />
            <text className="mono" x="222" y="192">
              UnhealthyThresholdCount 2
            </text>
            <text className="link" x="222" y="206">
              AWS docs ↗
            </text>
            <text className="stamp" x="372" y="206">
              DOCUMENTED
            </text>
          </g>

          <rect className="wall" x="466" y="30" width="5" height="190" />
          {AWAY.map(({ name, what, y }, i) => {
            const sent = SENT[i] ?? 0;
            const state =
              beat === sent ? " go" : beat > sent ? " go stopped" : "";
            return (
              <g key={name} className={`away${state}`}>
                <rect
                  className="frame dashed"
                  x="514"
                  y={y - 18}
                  width="120"
                  height="36"
                />
                <text x="526" y={y + 5}>
                  {name}
                </text>
                <g className="packet out">
                  <rect x="440" y={y - 4} width="12" height="8" />
                  <text className="small" x="380" y={y - 8}>
                    {what}
                  </text>
                </g>
                <text className="cross" x="476" y={y + 5}>
                  ✕
                </text>
              </g>
            );
          })}
          <text className={`blocked${on(SENT[0] ?? 0)}`} x="476" y="22">
            connect-src 'none'
          </text>

          {TICKS.map((tick, i) => (
            <text
              key={tick}
              className={`tick${on(TICKED[i] ?? 0)}`}
              x={[20, 230, 420][i % 3]}
              y={i < 3 ? 312 : 342}
            >
              ✓ {tick}
            </text>
          ))}
        </svg>
        <button
          type="button"
          className="outline small"
          onClick={toggle}
          aria-label={`${paused ? "Play" : "Pause"} the proof`}
        >
          {paused ? "Play" : "Pause"}
        </button>
      </div>
      <div className="proof">
        {POINTS.map(([title, text], i) => (
          <p
            key={title}
            className={moving && pointAt(beat) === i ? "point on" : "point"}
          >
            <strong>{title}</strong> {text}
          </p>
        ))}
      </div>
    </section>
  );
}
