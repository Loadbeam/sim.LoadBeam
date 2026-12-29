import { useEffect, useRef, useState } from "react";
import { DESCRIPTION, STEPS, simulated } from "./hero.ts";
import darkTimeline from "./hero-video/dark.json";
import darkVideo from "./hero-video/dark.mp4";
import darkWebm from "./hero-video/dark.webm";
import darkEnd from "./hero-video/dark-end.webp";
import lightTimeline from "./hero-video/light.json";
import lightVideo from "./hero-video/light.mp4";
import lightWebm from "./hero-video/light.webm";
import lightEnd from "./hero-video/light-end.webp";
import { prefersStill } from "./motion.ts";

/**
 * A real run of the cockpit, recorded in each theme by apps/site/scripts/record-hero.mjs,
 * with seconds of video paired to seconds of the simulation.
 */
const RECORDINGS = {
  dark: {
    webm: darkWebm,
    mp4: darkVideo,
    end: darkEnd,
    timeline: darkTimeline as [number, number][],
  },
  light: {
    webm: lightWebm,
    mp4: lightVideo,
    end: lightEnd,
    timeline: lightTimeline as [number, number][],
  },
};
/** The recording's size, in pixels. */
const SHOT = { wide: 1280, tall: 792 };

/**
 * A recorded run of the cockpit, on a loop, in the theme of the page. Its
 * Pause also stops the globe behind the hero, through onPausedChange.
 */
export function HeroCockpit({
  theme,
  onPausedChange,
}: {
  theme: "dark" | "light";
  onPausedChange: (paused: boolean) => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const [still] = useState(prefersStill);
  const [paused, setPaused] = useState(still);
  const pausedRef = useRef(paused);
  pausedRef.current = paused;
  useEffect(() => onPausedChange(paused), [paused, onPausedChange]);
  const [time, setTime] = useState(0);
  const recording = RECORDINGS[theme];

  // A new theme loads a new file, so it carries on from where the last one was.
  useEffect(() => {
    const element = video.current;
    if (!element) return;
    element.load();
    element.currentTime = time;
    if (!paused) element.play().catch(() => setPaused(true));
  }, [recording]);

  // Off screen it rests, and carries on when it comes back, unless paused.
  useEffect(() => {
    const element = video.current;
    if (!element) return;
    const watch = new IntersectionObserver(([entry]) => {
      if (!entry?.isIntersecting) element.pause();
      else if (!pausedRef.current) element.play().catch(() => setPaused(true));
    });
    watch.observe(element);
    return () => watch.disconnect();
  }, []);

  const toggle = () => {
    const element = video.current;
    if (!element) return;
    if (element.paused) {
      setPaused(false);
      element.play().catch(() => setPaused(true));
    } else {
      element.pause();
      setPaused(true);
    }
  };
  const now = still
    ? Number.POSITIVE_INFINITY
    : simulated(recording.timeline, time);
  const shown = STEPS.filter((step) => now >= step.at);
  const step = shown.at(-1);
  const caption = step
    ? `${shown.length} of ${STEPS.length}: ${step.text}`
    : "A stack across three regions, at peak traffic";

  return (
    <figure className="hero-cockpit">
      <div className="hero-cockpit-bar">
        <span className="hero-dots" aria-hidden="true">
          <i />
          <i />
          <i />
        </span>
        <span
          className="hero-state"
          data-state={step?.missed ? "missed" : "run"}
          aria-hidden="true"
        >
          {step?.missed ? "Missed the goal" : "Running"}
        </span>
      </div>
      {still ? (
        <img src={recording.end} alt="" width={SHOT.wide} height={SHOT.tall} />
      ) : (
        <video
          ref={video}
          poster={recording.end}
          muted
          playsInline
          loop
          autoPlay
          aria-hidden="true"
          tabIndex={-1}
          width={SHOT.wide}
          height={SHOT.tall}
          onTimeUpdate={(event) => setTime(event.currentTarget.currentTime)}
        >
          <source src={recording.webm} type="video/webm" />
          <source src={recording.mp4} type="video/mp4" />
        </video>
      )}
      <figcaption className="hero-cockpit-foot">
        <span aria-hidden="true">{caption}</span>
        <span className="hidden">{DESCRIPTION}</span>
        {!still && (
          <button type="button" aria-pressed={paused} onClick={toggle}>
            {paused ? "Play" : "Pause"}
          </button>
        )}
      </figcaption>
    </figure>
  );
}
