import { useEffect, useState } from "react";
import { ALB_BEHAVIOUR } from "../../vendors/aws-alb.ts";
import { AUTO_SCALING_BEHAVIOUR } from "../../vendors/aws-autoscaling.ts";
import { useMotion } from "./motion.ts";

const pageOf = (url: string) => url.replace(/^https:\/\//, "");

/** Three of the simulator's real rules, with the source each one cites. */
const RULES = [
  {
    setting: "UnhealthyThresholdCount = 2",
    from: ALB_BEHAVIOUR.find(({ rule }) => rule.includes("Two failures")),
  },
  {
    setting: "Grace period = 300 s",
    from: AUTO_SCALING_BEHAVIOUR.find(({ rule }) => rule.includes("300 s")),
  },
  {
    setting: "Scale out after 3 minutes",
    from: AUTO_SCALING_BEHAVIOUR.find(({ rule }) => rule.includes("three")),
  },
];

const POINTS = [
  [
    "Every rule has a source.",
    "Vendor behaviour links to the vendor’s own page. Where the docs are silent, the simulator says “approximated”.",
  ],
  [
    "Your stack never leaves your browser.",
    "No backend, no account, no tracking, and the page’s content security policy blocks every outbound request.",
  ],
  [
    "It models behaviour, not your exact latency.",
    "You see how a config reacts and why. It will not predict your p99.",
  ],
  [
    "It is open source, and free forever.",
    "Found a wrong default? Send the page that proves it.",
  ],
] as const;

/** Beats of 1.1 s: each rule is read, then stamped, then a request is stopped. */
const BEATS = 12;
const DONE = 9;

export function Proof() {
  const { place, paused, moving, toggle } = useMotion<HTMLDivElement>();
  const [beat, setBeat] = useState(DONE);
  useEffect(() => {
    if (!moving) return;
    setBeat(0);
    const timer = window.setInterval(
      () => setBeat((now) => (now + 1) % BEATS),
      1100,
    );
    return () => window.clearInterval(timer);
  }, [moving]);
  const point = beat < 7 ? 0 : beat < 9 ? 1 : beat < 10 ? 2 : 3;

  return (
    <section className="band split grounds" aria-labelledby="trust-title">
      <div ref={place}>
        <h2 id="trust-title">Built to be checked, not believed</h2>
        <div
          className="audit"
          role="img"
          aria-label="Three of the simulator's rules, each with its AWS source and a stamp: documented, documented, approximated. Below them, a request from the page is stopped by its content security policy."
        >
          {RULES.map(({ setting, from }, i) => (
            <div
              key={setting}
              className={`rule${beat > i * 2 ? " seen" : ""}${beat > i * 2 + 1 ? " stamped" : ""}`}
            >
              <code>{setting}</code>
              <span className="source">
                {from?.label === "documented"
                  ? pageOf(from.source)
                  : "No AWS page says so. Read from its alarms."}
              </span>
              <b className={`stamp ${from?.label}`}>{from?.label}</b>
            </div>
          ))}
          <div className={`wall${beat >= 7 && beat < BEATS ? " hit" : ""}`}>
            <svg viewBox="0 0 220 40" aria-hidden="true">
              <rect className="box" x="1" y="4" width="76" height="32" />
              <text x="10" y="25">
                your stack
              </text>
              <rect className="packet" x="80" y="16" width="14" height="8" />
              <rect className="stop" x="204" y="0" width="5" height="40" />
              <text className="blocked" x="140" y="12">
                blocked
              </text>
            </svg>
            <span>
              <code>connect-src 'none'</code>: nothing leaves your browser.
            </span>
          </div>
        </div>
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
            className={moving && point === i ? "point on" : "point"}
          >
            <strong>{title}</strong> {text}
          </p>
        ))}
      </div>
    </section>
  );
}
