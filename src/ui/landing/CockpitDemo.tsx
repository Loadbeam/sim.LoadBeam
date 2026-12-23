import { useEffect, useRef, useState } from "react";
import darkEvents from "./demo-video/dark.json";
import darkVideo from "./demo-video/dark.mp4";
import darkWebm from "./demo-video/dark.webm";
import darkEnd from "./demo-video/dark-end.webp";
import lightEvents from "./demo-video/light.json";
import lightVideo from "./demo-video/light.mp4";
import lightWebm from "./demo-video/light.webm";
import lightEnd from "./demo-video/light-end.webp";
import { useMotion } from "./motion.ts";

/**
 * A real run of the simulator, recorded in each theme, with what the cursor
 * clicked and when. The cursor is drawn here, because recordings leave it out.
 */
interface Moment {
  /** Seconds into the recording. */
  t: number;
  x: number | null;
  y: number | null;
  caption: string;
  step: number;
}
const RECORDINGS = {
  dark: {
    webm: darkWebm,
    mp4: darkVideo,
    end: darkEnd,
    moments: darkEvents as Moment[],
  },
  light: {
    webm: lightWebm,
    mp4: lightVideo,
    end: lightEnd,
    moments: lightEvents as Moment[],
  },
};
/** Where the recording was made, in pixels of the page. */
const SHOT = { wide: 1440, tall: 900 };
/** Seconds the cursor takes to reach what it clicks. */
const TRAVEL = 0.95;
const START: Moment = {
  t: 0,
  x: null,
  y: null,
  caption: "Two stacks, ready to test",
  step: 0,
};

const STEPS = [
  [
    "Describe",
    "Define the stack you run now and the one you propose, or start from an example.",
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
    "Download a report with every result, the config changes, and the cost line by line with links to check it at AWS. Export Proposed as Terraform to deploy it.",
  ],
] as const;

export function CockpitDemo({ theme }: { theme: "dark" | "light" }) {
  const { webm, mp4, end, moments } = RECORDINGS[theme];
  const { place, paused, moving, toggle } = useMotion<HTMLDivElement>();
  const player = useRef<HTMLVideoElement>(null);
  const cursor = useRef<HTMLDivElement>(null);
  const [now, setNow] = useState<Moment>(moments.at(-1) ?? START);
  const [taps, setTaps] = useState(0);
  const [pointing, setPointing] = useState(false);

  useEffect(() => {
    const element = player.current;
    if (!element) return;
    if (!moving) {
      element.pause();
      return;
    }
    element.play().catch(() => {});
    let frame = 0;
    const follow = () => {
      const time = element.currentTime;
      const passed = moments.filter((moment) => moment.t <= time);
      setNow(passed.at(-1) ?? START);
      setTaps(passed.filter((moment) => moment.x !== null).length);
      // The cursor heads for the next click shortly before it happens.
      const next = moments.find(
        (moment) =>
          moment.x !== null &&
          moment.t > time &&
          moment.t - time < TRAVEL + 0.4,
      );
      const last = passed.findLast((moment) => moment.x !== null);
      const aim = next ?? last;
      const pointer = cursor.current;
      if (pointer && aim?.x != null && aim.y != null) {
        // Through the CSS object model, which the content security policy allows.
        pointer.style.setProperty("--x", `${(aim.x / SHOT.wide) * 100}%`);
        pointer.style.setProperty("--y", `${(aim.y / SHOT.tall) * 100}%`);
      }
      setPointing(aim !== undefined && time < (moments.at(-1)?.t ?? 0));
      frame = requestAnimationFrame(follow);
    };
    frame = requestAnimationFrame(follow);
    return () => cancelAnimationFrame(frame);
  }, [moving, moments]);

  const finished = !moving && now === moments.at(-1);
  return (
    <div className="cockpit-grid">
      <ol className="layers steps">
        {STEPS.map(([title, text], i) => (
          <li
            key={title}
            className={!finished && now.step === i ? "layer on" : "layer"}
          >
            <h3>{title}</h3>
            <p>{text}</p>
          </li>
        ))}
      </ol>
      <div className="cockpit-show" ref={place}>
        <div className="demo">
          <div className="demo-frame">
            <video
              ref={player}
              key={theme}
              poster={end}
              muted
              loop
              playsInline
              preload="none"
              width={1280}
              height={800}
              aria-label="A real run in the cockpit. Lose the main region is ticked and run at four times speed. Current stays down. Proposed fails over to us-west-2 in 63 s, 3 s over the goal. The suggested fix, a 15 s health check interval at no extra cost, is taken and run again, and Proposed recovers in 34 s."
            >
              <source src={webm} type="video/webm" />
              <source src={mp4} type="video/mp4" />
            </video>
            <div
              ref={cursor}
              className={`demo-cursor${pointing ? " shown" : ""}${taps % 2 ? " tap" : taps ? " tap-again" : ""}`}
              aria-hidden="true"
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M3 2l7.5 19 2.6-7.6L21 11z" />
              </svg>
              <i className="demo-ring" />
            </div>
          </div>
        </div>
        <p className="demo-caption" aria-hidden="true">
          <span>{finished ? "Result" : moments.indexOf(now) + 1 || "·"}</span>
          {now.caption}
        </p>
        <button
          type="button"
          className="outline small"
          onClick={toggle}
          aria-label={`${paused ? "Play" : "Pause"} the cockpit demo`}
        >
          {paused ? "Play" : "Pause"}
        </button>
      </div>
    </div>
  );
}
