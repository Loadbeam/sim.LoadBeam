import type { Surge } from "./types.ts";

/** Total traffic over time. It changes only when a surge starts or ends. */
export class Traffic {
  private readonly pieces: { from: number; rate: number }[];
  private piece = 0;

  constructor(rate: number, surges: readonly Surge[]) {
    const changes = new Set([0]);
    for (const { at, until } of surges) {
      changes.add(at);
      if (until !== undefined) changes.add(until);
    }
    this.pieces = [...changes]
      .sort((a, b) => a - b)
      .map((from) => ({
        from,
        rate: surges
          .filter(({ at, until }) => at <= from && !(until && until <= from))
          .reduce((product, { factor }) => product * factor, rate),
      }));
  }

  /** How many requests to expect in a run this long. */
  expected(duration: number): number {
    return this.pieces.reduce((sum, { from, rate }, i) => {
      const end = Math.min(this.pieces[i + 1]?.from ?? duration, duration);
      return sum + Math.max(0, end - from) * rate;
    }, 0);
  }

  /** The time by which `requests` more are expected. Call it in time order. */
  after(now: number, requests: number): number {
    let time = now;
    let left = requests;
    for (;;) {
      const { rate } = this.pieces[this.piece] as { rate: number };
      const end = this.pieces[this.piece + 1]?.from ?? Number.POSITIVE_INFINITY;
      if (time + left / rate <= end) return time + left / rate;
      left -= (end - time) * rate;
      time = end;
      this.piece++;
    }
  }
}
