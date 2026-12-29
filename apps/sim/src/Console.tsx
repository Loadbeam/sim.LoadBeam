import { type Line, reachedBy, stamp, TAGS } from "@loadbeam/cockpit/log.ts";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Playback } from "./playback.ts";
import { STACK_NAMES } from "./StackPanel.tsx";
import type { Side } from "./use-results.ts";

interface Props {
  lines: readonly Line[];
  /** One stack's lines, or null for both. */
  only: Side | null;
  /** Keep the newest line in view as the clock runs. */
  follow: boolean;
  /** Once the failure has played to its end, the whole log shows. */
  finished: boolean;
  playback: Playback;
}

/** The run as a log: each line appears when the clock reaches it. */
export function Console({ lines, only, follow, finished, playback }: Props) {
  const list = useRef<HTMLOListElement>(null);
  const now = useRef<HTMLSpanElement>(null);
  // What has played stays when the clock is moved back, as on the timeline.
  const reached = () =>
    finished ? lines.length : reachedBy(lines, playback.reached);
  const [count, setCount] = useState(reached);
  useEffect(() => {
    const update = () => {
      // React skips the render when the count is the same.
      setCount(finished ? lines.length : reachedBy(lines, playback.reached));
      if (now.current) now.current.textContent = stamp(playback.time);
    };
    update();
    return playback.onFrame(update);
  }, [lines, finished, playback]);
  const shown = lines
    .slice(0, count)
    .filter(({ side }) => only === null || side === null || side === only);
  useLayoutEffect(() => {
    const box = list.current?.closest<HTMLElement>("[role='tabpanel']");
    if (!follow || !box) return;
    const end = () => {
      box.scrollTop = box.scrollHeight;
    };
    end();
    // A narrower window wraps the lines, which moves the newest out of view.
    const sizes = new ResizeObserver(end);
    sizes.observe(box);
    return () => sizes.disconnect();
  }, [follow, shown.length]);

  return (
    <ol ref={list} className="console">
      {shown.map(({ at, side, text, because, begins }, i) => (
        <li key={`${i}${at}${side}`} className={begins ? "start" : undefined}>
          <button
            type="button"
            onClick={() => {
              playback.pause();
              playback.seek(at);
            }}
          >
            <span className="when">{stamp(at)}</span>
            <span className={`tag ${side ?? "both"}`}>
              {!begins && (
                <>
                  <span aria-hidden="true">{side ? TAGS[side] : "BOTH"}</span>
                  <span className="hidden">
                    {side ? STACK_NAMES[side] : "Both stacks"}
                  </span>
                </>
              )}
            </span>
            <span className="what">{text}</span>
            <span className="why">{because}</span>
          </button>
        </li>
      ))}
      {!finished && (
        <li className="now" aria-hidden="true">
          <span ref={now} className="when" />
          <span className="tag" />
          <span className="cursor" />
        </li>
      )}
    </ol>
  );
}
