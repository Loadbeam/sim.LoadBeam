/**
 * Things that will happen, earliest first. Equal times keep the order they were
 * added in, so a run never depends on how a sort breaks ties. It holds a few
 * hundred entries at most, so inserting into a sorted list is fast enough.
 */
export class Agenda<T> {
  private readonly entries: { at: number; item: T }[] = [];
  /** Infinity when nothing is left. */
  nextAt = Number.POSITIVE_INFINITY;

  add(at: number, item: T): void {
    // Sorted latest first, because taking from the end of an array is cheap.
    let low = 0;
    let high = this.entries.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if ((this.entries[middle]?.at ?? 0) > at) low = middle + 1;
      else high = middle;
    }
    this.entries.splice(low, 0, { at, item });
    this.nextAt = this.entries.at(-1)?.at ?? Number.POSITIVE_INFINITY;
  }

  take(): T | undefined {
    const entry = this.entries.pop();
    this.nextAt = this.entries.at(-1)?.at ?? Number.POSITIVE_INFINITY;
    return entry?.item;
  }
}
