import { LAST } from "@loadbeam/cockpit/draw-track.ts";
import { STAYS_RECOVERED_FOR } from "@loadbeam/engine/engine/measure.ts";
import { useCallback, useSyncExternalStore } from "react";
import type { Playback } from "./playback.ts";

/**
 * Follows something that can change on every frame. It is read as text, so that
 * a frame in which nothing changed renders nothing.
 */
export function useFrame(playback: Playback, read: () => string): string {
  const watch = useCallback(
    (changed: () => void) => {
      const stopFrames = playback.onFrame(changed);
      const stopChanges = playback.watch(changed);
      return () => {
        stopFrames();
        stopChanges();
      };
    },
    [playback],
  );
  return useSyncExternalStore(watch, read);
}

/**
 * Whether a click changes the run on screen, has to wait for the next one, or is
 * not possible. Nothing can break before the failure does, or so late that the
 * run is over before it can show a recovery.
 */
export function moment(
  { running, time }: Playback,
  changeable: boolean,
): "live" | "shut" | "next" {
  if (!changeable || !running || time >= LAST) return "next";
  return time < 0 || time > LAST - STAYS_RECOVERED_FOR ? "shut" : "live";
}
