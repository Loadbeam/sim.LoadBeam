import type { Result } from "@loadbeam/engine/engine/types.ts";
import type { Subject } from "@loadbeam/engine/scenarios/own.ts";
import type { Note } from "./draw-flow.ts";
import type { Traffic } from "./traffic.ts";

const REPLACED: Note = { text: "Replaced", coming: false };
const BOOTING: Note = { text: "Booting", coming: true };

const NOTES: Record<string, Note> = {
  crashed: { text: "Crashed", coming: false },
  booting: { text: "Restarting", coming: true },
  stopped: { text: "Shut down", coming: false },
  terminated: { text: "Terminated", coming: false },
};

/** What auto scaling and the load balancer think of targets at a moment. */
function verdicts({ events }: Result, time: number) {
  /** Taken out, or still to pass a check. */
  const out = new Set<number | null>();
  const booting = new Set<number | null>();
  const replaced = new Set<number | null>();
  for (const { at, kind, target } of events) {
    if (at > time) break;
    if (kind === "targetRemoved" || kind === "targetRegistered") {
      out.add(target);
      if (kind === "targetRegistered") booting.delete(target);
    } else if (kind === "targetReturned") out.delete(target);
    else if (kind === "targetLaunched") booting.add(target);
    else if (kind === "targetTerminated") replaced.add(target);
  }
  return { out, booting, replaced };
}

/** Why each target is not serving at a moment, in the shape of the stack. */
export function notesAt(
  /** In the order the engine numbers them. */
  subjects: readonly Subject[],
  result: Result,
  { toTarget, ids }: Traffic,
  time: number,
): (Note | null)[][][] {
  const { out, booting, replaced } = verdicts(result, time);
  return toTarget.map((zones, region) =>
    zones.map((flows, zone) =>
      flows.map(({ sent }, i) => {
        const target = ids[region]?.[zone]?.[i] ?? -1;
        if (replaced.has(target)) return REPLACED;
        if (booting.has(target)) return BOOTING;
        // One auto scaling launched is told apart only by what it went through.
        const subject = subjects[target];
        if (!subject) {
          const first = subjects[ids[region]?.[zone]?.[0] ?? -1];
          if (first?.lost(time)) return { text: "Down", coming: false };
          return sent === 0 && out.has(target)
            ? { text: "Starting", coming: true }
            : null;
        }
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
