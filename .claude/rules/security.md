---

paths:

- "src/**"
- "scripts/**"
- "tests/**"
- ".github/**"

---

# Security rules

CodeQL scans everything here, tests included, and a medium or worse alert
blocks the merge. Write code it can see is safe, not code that is safe only
because of a check somewhere else.

- Outside data is untrusted: share links, messages to the worker and
  `localStorage`. Check it where it comes in, with the existing parsers, and
  pass on only typed, range-checked values.
- Never use an outside value as an object key. Index arrays with whole numbers
  that `validate()` or the share-link schema has checked, or use a `Map`.
  `obj[name] = value` with a name from outside can reach `__proto__`.
- Never put data into HTML: no `innerHTML`, `outerHTML`, `insertAdjacentHTML`
  or `dangerouslySetInnerHTML`. React text and `textContent` only.
- A regular expression used as a check is anchored as a whole,
  `^(?:a|b)$`, not `^a|b`. A pattern for HTML tags ignores case.
- Workflows: actions pinned by commit SHA, `permissions` as narrow as each job
  needs, `persist-credentials: false`, and no `${{ }}` of untrusted text inside
  `run:`. Run `zizmor --offline .github/workflows` before pushing.
- A tool added to CI runs from its own release, pinned by version and SHA-256,
  rather than through an Action that needs a licence or a token.
- If CodeQL flags something that cannot happen, add a test that proves it and
  put the reason in the pull request. The owner dismisses the alert in GitHub;
  never leave one open or dismiss it without a reason.
