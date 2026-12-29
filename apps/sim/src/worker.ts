import { type Job, work } from "./jobs.ts";

// This file runs in a worker, where `self` is not a window. Only the two
// members used here are described.
const scope = self as unknown as {
  onmessage: ((event: MessageEvent<Job>) => void) | null;
  postMessage(message: unknown): void;
};

scope.onmessage = ({ data }) => scope.postMessage(work(data));
