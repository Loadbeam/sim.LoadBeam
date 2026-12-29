---

paths:

- "packages/engine/src/engine/**"
- "tests/unit/**"

---

# Engine rules

- Same scenario and seed, same bytes out. Randomness comes only from the seeded
  streams passed in. No `Math.random`, `Date`, `performance` or `crypto`.
- Arrivals, service times and routing each use their own stream, so changing
  one setting on B cannot change the traffic A and B receive.
- No DOM, React or worker APIs. `tsconfig.engine.json` enforces this.
- Never iterate in an order that depends on object key insertion by a caller.
- In the event loop, avoid allocating per request. Measure before optimising
  anything else.
- Every routing change emits a timeline event with its target, the setting
  responsible and the setting's value.
- Raise `ENGINE_VERSION` when the same scenario would give a different result.
