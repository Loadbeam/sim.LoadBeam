/** Puts `value` where the smallest one was. `heap` must be ordered already. */
export function replaceSmallest(
  heap: Float64Array | number[],
  size: number,
  value: number,
): void {
  let i = 0;
  for (;;) {
    let child = 2 * i + 1;
    if (child >= size) break;
    let smallest = heap[child] as number;
    if (child + 1 < size) {
      const right = heap[child + 1] as number;
      if (right < smallest) {
        smallest = right;
        child++;
      }
    }
    if (smallest >= value) break;
    heap[i] = smallest;
    i = child;
  }
  heap[i] = value;
}

export function push(heap: number[], value: number): void {
  let i = heap.length;
  heap.push(value);
  while (i > 0) {
    const parent = (i - 1) >> 1;
    const above = heap[parent] as number;
    if (above <= value) break;
    heap[i] = above;
    i = parent;
  }
  heap[i] = value;
}

/** Drops every value up to and including `limit`. */
export function dropUpTo(heap: number[], limit: number): void {
  while (heap.length > 0 && (heap[0] as number) <= limit) {
    const last = heap.pop() as number;
    if (heap.length > 0) replaceSmallest(heap, heap.length, last);
  }
}
