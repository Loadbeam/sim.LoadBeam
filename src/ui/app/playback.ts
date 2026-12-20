import { FIRST, LAST } from "./draw-track.ts";

/** Where a run starts playing: a moment of normal traffic first. */
export const LEAD_IN = -10;
/** Simulated seconds per real second, at normal speed. */
const PACE = 16;
/** How far the dots move each real second. */
const DRIFT = 46;

/**
 * One clock for both stacks. It lives outside React, because it changes on
 * every frame and only the canvases need to know.
 */
export class Playback {
  time = FIRST;
  travel = 0;
  playing = false;
  speed = 1;
  /** Before the first run only the dots move. */
  running = false;
  private frame = 0;
  private last = 0;
  private readonly listeners = new Set<() => void>();

  /** For React, which needs to know only when buttons change. */
  version = 0;
  private readonly watchers = new Set<() => void>();

  onFrame(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  watch = (watcher: () => void): (() => void) => {
    this.watchers.add(watcher);
    return () => this.watchers.delete(watcher);
  };

  getVersion = (): number => this.version;

  draw(): void {
    for (const listener of this.listeners) listener();
  }

  seek(time: number): void {
    this.time = Math.max(FIRST, Math.min(LAST, time));
    this.draw();
  }

  play(): void {
    if (this.running && this.time >= LAST) this.time = LEAD_IN;
    this.playing = true;
    this.last = performance.now();
    cancelAnimationFrame(this.frame);
    this.frame = requestAnimationFrame(this.tick);
    this.changed();
  }

  pause(): void {
    this.playing = false;
    cancelAnimationFrame(this.frame);
    this.changed();
  }

  setSpeed(speed: number): void {
    this.speed = speed;
    this.changed();
  }

  private changed(): void {
    this.version++;
    for (const watcher of this.watchers) watcher();
    this.draw();
  }

  private readonly tick = (now: number): void => {
    // A frame's timestamp can be earlier than the moment we asked for it.
    const passed = Math.min(0.05, Math.max(0, (now - this.last) / 1000));
    this.last = now;
    this.travel += passed * DRIFT;
    if (this.running) {
      this.time = Math.min(LAST, this.time + passed * PACE * this.speed);
      if (this.time >= LAST) {
        this.pause();
        return;
      }
    }
    this.draw();
    this.frame = requestAnimationFrame(this.tick);
  };
}
