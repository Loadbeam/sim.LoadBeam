import { useEffect, useRef, useState } from "react";
import { useMotion } from "./motion.ts";

const FRAMES = import.meta.glob<string>("./demo/*.webp", {
  eager: true,
  import: "default",
});
const frame = (theme: "dark" | "light", n: number) =>
  FRAMES[`./demo/${theme}-${n}.webp`] ?? "";

/** Where the screenshots were taken, in pixels of the page. */
const SHOT = { wide: 1440, tall: 900 };

/** One session, as a visitor would click through it. */
const SCRIPT: {
  caption: string;
  /** What the cursor clicks next, if anything. */
  click: [number, number] | null;
  hold: number;
  step: number;
}[] = [
  { caption: "Untick Test all", click: [1150, 173], hold: 1400, step: 1 },
  {
    caption: "Pick an outage: lose the main region",
    click: [1150, 334],
    hold: 900,
    step: 1,
  },
  { caption: "Press Run", click: [40, 755], hold: 900, step: 1 },
  {
    caption: "us-east-1 is down, and Today fails completely",
    click: null,
    hold: 1900,
    step: 1,
  },
  {
    caption: "Proposed fails over to us-west-2",
    click: null,
    hold: 1700,
    step: 1,
  },
  {
    caption: "63 s, 3 s over the goal. Try the fix it found",
    click: [1150, 404],
    hold: 2300,
    step: 2,
  },
  {
    caption: "Check interval 15 s, at no extra cost. Run again",
    click: [40, 755],
    hold: 1000,
    step: 2,
  },
  {
    caption: "34 s, inside the goal, for free",
    click: null,
    hold: 3400,
    step: 3,
  },
];
const LAST = SCRIPT.length - 1;
/** How long the cursor takes to get somewhere, in milliseconds. */
const MOVE = 950;

const STEPS = [
  [
    "Describe",
    "Define the stack you run today and the one you propose, or start from an example. Terraform import is coming.",
  ],
  [
    "Run",
    "Tick the outages to test. Each hits both stacks at peak load, one after another.",
  ],
  [
    "Tune",
    "Take the suggested fix, or change any setting, and run again. The last outage stays as an outline, so you see what it bought.",
  ],
  [
    "Finish",
    "Download a report with every result, the config changes, and the cost line by line with links to check it at AWS.",
  ],
] as const;

export function CockpitDemo({ theme }: { theme: "dark" | "light" }) {
  const { place, paused, moving, toggle } = useMotion<HTMLDivElement>();
  const [at, setAt] = useState(moving ? 0 : LAST);
  const [aim, setAim] = useState<[number, number] | null>(null);
  const [tap, setTap] = useState(0);
  const cursor = useRef<HTMLDivElement>(null);
  const started = useRef(false);

  // It rests on the result until it first comes into view.
  useEffect(() => {
    if (!moving || started.current) return;
    started.current = true;
    setAt(0);
  }, [moving]);

  useEffect(() => {
    if (!moving) return;
    const now = SCRIPT[at] ?? SCRIPT[0];
    if (!now) return;
    const timers: number[] = [];
    const next = () => setAt((value) => (value + 1) % SCRIPT.length);
    if (now.click) {
      const target = now.click;
      timers.push(
        window.setTimeout(() => setAim(target), now.hold),
        window.setTimeout(() => setTap((n) => n + 1), now.hold + MOVE),
        window.setTimeout(next, now.hold + MOVE + 300),
      );
    } else {
      timers.push(window.setTimeout(next, now.hold));
    }
    return () => {
      for (const timer of timers) window.clearTimeout(timer);
    };
  }, [at, moving]);

  // The cursor is placed through the CSS object model, which the content
  // security policy allows, unlike style attributes.
  useEffect(() => {
    const element = cursor.current;
    if (!element || !aim) return;
    element.style.setProperty("--x", `${(aim[0] / SHOT.wide) * 100}%`);
    element.style.setProperty("--y", `${(aim[1] / SHOT.tall) * 100}%`);
  }, [aim]);

  const shown = SCRIPT[at] ?? SCRIPT[LAST];
  const still = !moving && at === LAST;
  return (
    <>
      <p className="demo-caption" aria-hidden="true">
        <span>{still ? "Result" : at + 1}</span>
        {shown?.caption}
      </p>
      <div className="demo" ref={place}>
        <div
          className="demo-frame"
          role="img"
          aria-label="The cockpit, in use. Lose the main region is ticked and run. Today stays down and Proposed fails over in 63 s, 3 s over the goal. The suggested fix, a 15 s check interval at no extra cost, is taken and run again, and Proposed now recovers in 34 s."
        >
          {SCRIPT.map(({ caption }, n) => (
            <img
              key={caption}
              src={frame(theme, n + 1)}
              alt=""
              width={1280}
              height={800}
              loading="lazy"
              decoding="async"
              className={n === at ? "on" : undefined}
            />
          ))}
          <div
            ref={cursor}
            className={`demo-cursor${aim && !still ? " shown" : ""}${tap % 2 ? " tap" : tap ? " tap-again" : ""}`}
            aria-hidden="true"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M3 2l7.5 19 2.6-7.6L21 11z" />
            </svg>
            <i className="demo-ring" />
          </div>
        </div>
      </div>
      <button
        type="button"
        className="outline small"
        onClick={toggle}
        aria-label={`${paused ? "Play" : "Pause"} the cockpit demo`}
      >
        {paused ? "Play" : "Pause"}
      </button>
      <ol className="steps">
        {STEPS.map(([title, text], i) => (
          <li
            key={title}
            className={!still && shown?.step === i ? "on" : undefined}
          >
            <h3>{title}</h3>
            <p>{text}</p>
          </li>
        ))}
      </ol>
    </>
  );
}
