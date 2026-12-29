---

name: add-failure-scenario
description: Add a failure type or a preset A/B comparison to the simulator. Use when asked for a new outage, failure mode or preset.
---

# Add a failure or preset

1. Write one sentence naming the lesson: which setting makes the difference,
   and what the user should see. If A and B would look alike, stop and say so.
2. Work out the expected result by hand: detection time, recovery time and load
   on the surviving targets.
3. Add that as a failing acceptance test.
4. For a new failure type, add the engine behaviour and its timeline events.
   For a preset, only add data in `packages/engine/src/scenarios`.
5. Change one setting between A and B. If more must differ, explain why.
6. Run it with five seeds. The lesson must hold for all of them.
7. Run `pnpm verify`.
