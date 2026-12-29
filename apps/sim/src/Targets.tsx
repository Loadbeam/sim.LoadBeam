import { FAILS_AT, SLOWDOWN } from "@loadbeam/engine/scenarios/failures.ts";
import {
  isFull,
  MOST_BREAKS,
  type Own,
  type Subject,
  targetName,
} from "@loadbeam/engine/scenarios/own.ts";
import {
  BOOT,
  type Condition,
  type Deed,
  deedsFor,
  type Place,
} from "@loadbeam/engine/scenarios/targets.ts";
import { type RefObject, useState } from "react";
import { fullNote, Menu, type Opened } from "./Menu.tsx";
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
  /** Whether a click can change the run on screen, or the next one. */
  can: { now: boolean; next: boolean };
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
  const { list, stackName, now, next, planned, playback, onAct, can } = props;
  const [open, setOpen] = useState<Opened | null>(null);
  const read = (subjects: readonly Subject[], time: number) =>
    subjects.map(({ at, lost, startable }) => {
      const { machine, drained } = at(time);
      return [
        machine,
        drained && "drained",
        lost(time) && "lost",
        !startable(time) && "stuck",
      ]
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
  const locked = !(live ? can.now : can.next);
  const conditions = all.map((text) => {
    const [machine, ...more] = text.split("+");
    return {
      machine: machine as Condition["machine"],
      drained: more.includes("drained"),
      lost: more.includes("lost"),
      stuck: more.includes("stuck"),
    };
  });

  const subject = open ? next[open.button] : undefined;
  const condition = open ? conditions[open.button] : undefined;
  const own = live ? props.shown : planned;
  const full = own !== null && isFull(own);
  // A restart keeps its machine, but what was shut down needs a new one.
  const stuck = live && condition?.stuck && condition.machine === "stopped";
  const offered = condition
    ? choices(condition, live, planned !== null).filter(
        (deed) =>
          // Leaving a target alone takes something off the list.
          (!full || (deed === "ok" && !live)) && !(deed === "restart" && stuck),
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
            when === "shut" ||
            locked ||
            lost ||
            (live && machine === "terminated");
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
              aria-expanded={i === open?.button}
              aria-label={`${capital(name)}, ${how}${plan}${locked ? ". Select Custom to change it" : ". Actions"}`}
              onClick={() => !isOff && setOpen({ button: i })}
            />
          );
        })}
      </div>
      <Menu
        list={list}
        open={open}
        onClose={() => setOpen(null)}
        shut={when === "shut"}
        title={
          subject
            ? `${capital(targetName(subject.place))}, ${stackName} only`
            : ""
        }
        note={
          full
            ? fullNote(MOST_BREAKS)
            : stuck
              ? "AWS has no capacity in this zone, so it cannot start."
              : null
        }
        items={offered.flatMap((deed) =>
          subject && condition
            ? {
                ...wording(deed, condition, live),
                act: () =>
                  onAct(subject.place, deed, live ? playback.time : null),
              }
            : [],
        )}
      />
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
