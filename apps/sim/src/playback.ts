import { FIRST, LAST } from "@loadbeam/cockpit/draw-track.ts";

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
  /** Until a run starts, only the dots move and the clock stands still. */
  running = false;
  /** How far this run has played. Nothing after it may show. */
  reached = FIRST;
  /** Waiting in the middle of a run for what happens next to be worked out. */
  held = false;
  /**
   * Skip was pressed while the run could not move yet: its result was still
   * being worked out. It skips as soon as the run can.
   */
  private skipping = false;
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

  private soon = 0;
  /**
   * Draws once before the next paint, however many ask. One render of the
   * cockpit asks from each stack, and every request draws everything.
   */
  drawSoon(): void {
    if (this.soon !== 0) return;
    this.soon = requestAnimationFrame(() => {
      this.soon = 0;
      this.draw();
    });
  }

  get finished(): boolean {
    return this.running && this.reached >= LAST;
  }

  /** Back to normal traffic, with no failure to look at yet. */
  reset(): void {
    this.running = false;
    this.held = false;
    this.skipping = false;
    this.time = FIRST;
    this.reached = FIRST;
    this.changed();
  }

  /** Starts a run. `known` shows all of its result from the start. */
  begin(known: boolean): void {
    this.running = true;
    this.time = LEAD_IN;
    this.reached = known ? LAST : LEAD_IN;
    this.play();
    if (this.skipping) this.skip();
  }

  /** Something broke at this moment, so what came after it no longer holds. */
  cut(time: number): void {
    this.running = true;
    this.held = true;
    this.time = time;
    this.reached = time;
    this.changed();
  }

  /** Carries on from the cut. `known` shows all of the result at once. */
  release(known: boolean): void {
    this.held = false;
    if (known) this.reached = LAST;
    this.changed();
    if (this.skipping) this.skip();
  }

  seek(time: number): void {
    if (!this.running || this.held) return;
    const before = this.finished;
    this.time = Math.max(FIRST, Math.min(LAST, time));
    this.reached = Math.max(this.reached, this.time);
    if (this.finished === before) this.draw();
    else this.changed();
  }

  /** Shows the whole result now. */
  skip(): void {
    this.skipping = this.held || !this.running;
    if (this.skipping) return;
    this.pause();
    this.seek(LAST);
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
    if (this.running && !this.held) {
      this.time = Math.min(LAST, this.time + passed * PACE * this.speed);
      this.reached = Math.max(this.reached, this.time);
      if (this.time >= LAST) {
        this.pause();
        return;
      }
    }
    this.draw();
    this.frame = requestAnimationFrame(this.tick);
  };
}
