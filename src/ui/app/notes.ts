import type { Result } from "../../engine/types.ts";
import type { Subject } from "../../scenarios/own.ts";
import type { Note } from "./draw-flow.ts";
import type { Traffic } from "./traffic.ts";

const NOTES: Record<string, Note> = {
  crashed: { text: "Crashed", coming: false },
  booting: { text: "Restarting", coming: true },
  stopped: { text: "Shut down", coming: false },
  terminated: { text: "Terminated", coming: false },
};

/** Targets the load balancer took out, or that still have to pass a check. */
function distrusted({ events }: Result, time: number): Set<number | null> {
  const out = new Set<number | null>();
  for (const { at, kind, target } of events) {
    if (at > time) break;
    if (kind === "targetRemoved" || kind === "targetRegistered") {
      out.add(target);
    } else if (kind === "targetReturned") out.delete(target);
  }
  return out;
}

/** Why each target is not serving at a moment, in the shape of the stack. */
export function notesAt(
  /** In the order the engine numbers them. */
  subjects: readonly Subject[],
  result: Result,
  { toTarget }: Traffic,
  time: number,
): (Note | null)[][][] {
  const out = distrusted(result, time);
  let index = 0;
  return toTarget.map((zones) =>
    zones.map((flows) =>
      flows.map(({ sent }) => {
        const target = index++;
        const subject = subjects[target];
        if (!subject) return null;
        if (subject.lost(time)) return { text: "Down", coming: false };
        const { machine, drained } = subject.at(time);
        const note = NOTES[machine];
        if (note) return note;
        if (subject.shifted(time) && sent === 0) {
          return { text: "Shifted", coming: true };
        }
        if (drained) return { text: "Drained", coming: true };
        // Load balancer nodes decide alone, so another one may still use it.
        return sent === 0 && out.has(target)
          ? { text: "Unhealthy", coming: true }
          : null;
      }),
    ),
  );
}
