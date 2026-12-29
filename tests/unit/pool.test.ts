import { DEFAULT_LOAD } from "@loadbeam/engine/scenarios/examples.ts";
import { ONE } from "@loadbeam/engine/scenarios/failures.ts";
import {
  buildScenario,
  buildStack,
  DEFAULT_SETUP,
} from "@loadbeam/engine/scenarios/setup.ts";
import { expect, test } from "vitest";
import { type Answer, type Job, work } from "../../apps/sim/src/jobs.ts";
import { Pool, type Thread } from "../../apps/sim/src/pool.ts";

/** Stands in for a worker. It answers only when told to. */
class Fake implements Thread {
  onmessage: Thread["onmessage"] = null;
  job: string | null = null;
  postMessage(job: Job) {
    this.job = job.failure;
  }
  terminate() {
    this.job = "closed";
  }
  answer() {
    const message = this.job ?? "";
    this.job = null;
    const data: Answer = { kind: "error", message };
    this.onmessage?.({ data } as MessageEvent<Answer>);
  }
}

const setUp = (size: number) => {
  const threads: Fake[] = [];
  const pool = new Pool(() => {
    const thread = new Fake();
    threads.push(thread);
    return thread;
  }, size);
  const answers: string[] = [];
  const jobs = (...names: string[]) =>
    names.map((failure) => ({
      job: { failure } as Job,
      done: (answer: Answer) =>
        answers.push(answer.kind === "error" ? answer.message : ""),
    }));
  const running = () => threads.map((thread) => thread.job);
  return { threads, pool, answers, jobs, running };
};

test("jobs are shared, and urgent ones go first", () => {
  const { threads, pool, answers, jobs, running } = setUp(2);
  pool.submit("runs", jobs("a", "b", "c", "d"));
  expect(running().sort()).toEqual(["a", "b"]);
  pool.submit("drag", jobs("urgent"));
  threads[0]?.answer();
  expect(threads[0]?.job).toBe("urgent");
  threads[1]?.answer();
  expect(threads[1]?.job).toBe("c");
  expect(answers.sort()).toEqual(["a", "b"]);
});

test("a newer batch replaces the old one, even its running jobs", () => {
  const { threads, pool, answers, jobs } = setUp(1);
  pool.submit("runs", jobs("old 1", "old 2"));
  pool.submit("runs", jobs("new"));
  threads[0]?.answer();
  expect(answers).toEqual([]);
  expect(threads[0]?.job).toBe("new");
  threads[0]?.answer();
  expect(answers).toEqual(["new"]);
});

test("cancelling a search frees its worker at once", () => {
  const { threads, pool, answers, jobs } = setUp(1);
  pool.submit("fix", jobs("long search"));
  pool.submit("fix", []);
  expect(threads[0]?.job).toBe("closed");
  pool.submit("drag", jobs("urgent"));
  expect(threads[1]?.job).toBe("urgent");
  threads[1]?.answer();
  expect(answers).toEqual(["urgent"]);
});

test("an empty batch cancels, and closing stops every worker", () => {
  const { threads, pool, answers, jobs, running } = setUp(2);
  pool.submit("runs", jobs("a", "b", "c"));
  pool.submit("runs", []);
  for (const thread of threads) thread.answer();
  expect(answers).toEqual([]);
  pool.close();
  expect(new Set(running())).toEqual(new Set(["closed"]));
});

test("a job that cannot run comes back as a message", () => {
  const stack = buildStack(DEFAULT_SETUP);
  const scenario = buildScenario(DEFAULT_LOAD);
  const job = {
    kind: "run",
    stack,
    scenario,
    sampleLimit: 1000,
    own: null,
    counts: ONE,
  } as const;
  expect(work({ ...job, failure: "target" }).kind).toBe("run");
  expect(work({ ...job, failure: "nope" })).toEqual({
    kind: "error",
    message: 'Unknown failure "nope".',
  });
  const broken = { ...scenario, duration: 0 };
  expect(work({ ...job, failure: "target", scenario: broken })).toMatchObject({
    kind: "error",
    message: expect.stringContaining("Duration in seconds"),
  });
});
