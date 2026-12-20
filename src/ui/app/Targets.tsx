import { type RefObject, useEffect, useRef, useState } from "react";
import { FAILS_AT, SLOWDOWN } from "../../scenarios/failures.ts";
import {
  isFull,
  MOST_BREAKS,
  type Own,
  type Subject,
  targetName,
} from "../../scenarios/own.ts";
import {
  BOOT,
  type Condition,
  type Deed,
  deedsFor,
  type Place,
} from "../../scenarios/targets.ts";
import type { Playback } from "./playback.ts";
import { moment, useFrame } from "./use-frame.ts";

interface Props {
  /** Their order is the order of the spots in the diagram, which places them. */
  list: RefObject<HTMLDivElement | null>;
  stackName: string;
  /** On screen. Null when no run can be changed. */
  now: readonly Subject[] | null;
  /** As the next run starts. */
  next: readonly Subject[];
  /** Everything broken by hand in the run on screen. */
  shown: Own | null;
  /** What will be done as the next run starts. */
  planned: Own | null;
  playback: Playback;
  onAct: (place: Place, deed: Deed, time: number | null) => void;
}

const CONDITIONS = {
  ok: "running",
  crashed: "crashed",
  booting: "restarting",
  stopped: "shut down",
  terminated: "terminated",
  slow: "slow",
} as const;

const DEEDS: Record<Deed, { name: string; does: string }> = {
  restart: {
    name: "Restart",
    does: `Down for ${BOOT} s, then it has to pass its health checks`,
  },
  stop: { name: "Shut down", does: "Down until you start it" },
  terminate: { name: "Terminate", does: "Gone for the rest of the run" },
  drain: {
    name: "Drain",
    does: "Gets nothing new and finishes what it has",
  },
  slow: {
    name: "Slow down",
    does: `Takes ${SLOWDOWN} times longer, so it may fail health checks`,
  },
  ok: { name: "Back to normal", does: "Serves as before" },
};

const START = {
  name: "Start",
  does: `Takes ${BOOT} s, then it has to pass its health checks`,
};
const PUT_BACK = {
  name: "Put back",
  does: "Serves again after one passed health check",
};
const LEAVE = { name: "Leave it running", does: "Nothing happens to it" };

/** A button over each target in the diagram, which opens what can be done. */
export function Targets(props: Props) {
  const { list, stackName, now, next, planned, playback, onAct } = props;
  /** An object, so that choosing the same one again opens the menu again. */
  const [open, setOpen] = useState<{ target: number } | null>(null);
  const menu = useRef<HTMLDivElement>(null);
  const read = (subjects: readonly Subject[], time: number) =>
    subjects.map(({ at, lost }) => {
      const { machine, drained } = at(time);
      return [machine, drained && "drained", lost(time) && "lost"]
        .filter(Boolean)
        .join("+");
    });
  const state = useFrame(playback, () => {
    const when = moment(playback, now !== null);
    const all =
      when === "next" || !now
        ? read(next, FAILS_AT)
        : read(now, playback.time + FAILS_AT);
    return [when, ...all].join(" ");
  });
  const [when, ...all] = state.split(" ");
  const live = when !== "next";
  const conditions = all.map((text) => {
    const [machine, ...more] = text.split("+");
    return {
      machine: machine as Condition["machine"],
      drained: more.includes("drained"),
      lost: more.includes("lost"),
    };
  });

  useEffect(() => {
    const box = menu.current;
    const button = list.current?.children[open?.target ?? -1];
    if (!box || !button) return;
    box.showPopover();
    const { left, top, height } = button.getBoundingClientRect();
    const beside = left - box.offsetWidth - 8;
    const middle = top + height / 2 - box.offsetHeight / 2;
    const most = window.innerHeight - box.offsetHeight - 8;
    box.style.left = `${Math.max(8, beside)}px`;
    box.style.top = `${Math.max(8, Math.min(most, middle))}px`;
    (box.querySelector("button") ?? box).focus();
  }, [open, list]);

  // Too late to do anything, or the next failure is about to start.
  useEffect(() => {
    if (when === "shut") menu.current?.hidePopover();
  }, [when]);

  const subject = open ? next[open.target] : undefined;
  const condition = open ? conditions[open.target] : undefined;
  const own = live ? props.shown : planned;
  const full = own !== null && isFull(own);
  const offered = condition
    ? choices(condition, live, planned !== null).filter(
        // Leaving a target alone takes something off the list.
        (deed) => !full || (deed === "ok" && !live),
      )
    : [];
  return (
    <>
      <div ref={list} className="targets">
        {next.map(({ place }, i) => {
          const { machine = "ok", drained, lost } = conditions[i] ?? {};
          const normal = machine === "ok" && !drained && !lost;
          const how = lost
            ? "down with its zone"
            : `${CONDITIONS[machine]}${drained ? ", drained" : ""}`;
          const plan = live || normal ? "" : " in the next run";
          const name = targetName(place);
          const isOff =
            when === "shut" || lost || (live && machine === "terminated");
          return (
            <button
              key={name}
              type="button"
              className={
                normal || lost ? undefined : live ? "changed" : "planned"
              }
              // Not `disabled`, which would lose the focus when it changes.
              aria-disabled={isOff}
              aria-haspopup="true"
              aria-expanded={i === open?.target}
              aria-label={`${capital(name)}, ${how}${plan}. Actions`}
              onClick={() => !isOff && setOpen({ target: i })}
            />
          );
        })}
      </div>
      <div
        ref={menu}
        popover="auto"
        tabIndex={-1}
        className="help deeds"
        onToggle={({ currentTarget }) => {
          // This comes late, when the menu can already be open again.
          if (!currentTarget.matches(":popover-open")) setOpen(null);
        }}
      >
        {subject && condition && (
          <>
            <p className="quiet">
              {capital(targetName(subject.place))}, {stackName} only
            </p>
            {full && (
              <p>
                One run can have {MOST_BREAKS} things broken by hand, and this
                one does.
              </p>
            )}
            {offered.map((deed) => {
              const { name, does } = wording(deed, condition, live);
              return (
                <button
                  key={deed}
                  type="button"
                  onClick={() => {
                    menu.current?.hidePopover();
                    onAct(subject.place, deed, live ? playback.time : null);
                  }}
                >
                  <b>{name}</b>
                  <span className="quiet">{does}</span>
                </button>
              );
            })}
          </>
        )}
      </div>
    </>
  );
}

/** Before a run anything can be planned, and planned again. */
function choices(now: Condition, live: boolean, planned: boolean): Deed[] {
  if (live || now.machine === "crashed") return deedsFor(now);
  const normal = now.machine === "ok" && !now.drained;
  const all = deedsFor({ machine: "ok", drained: false });
  return normal || !planned ? all : ["ok", ...all];
}

function wording(deed: Deed, now: Condition, live: boolean) {
  const off = now.machine === "stopped" || now.machine === "crashed";
  if (deed === "restart" && live && off) return START;
  if (deed === "ok" && !live) return LEAVE;
  if (deed === "ok" && now.drained) return PUT_BACK;
  return DEEDS[deed];
}

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
