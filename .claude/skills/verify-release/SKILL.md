---

name: verify-release
description: Check that a branch is ready for the user to review and merge. Use before saying a phase or pull request is done.
---

# Verify a branch before review

1. `pnpm install --frozen-lockfile`, then `pnpm verify`.
2. `pnpm audit --prod`, and `zizmor --offline .github/workflows` if a workflow
   changed. Report any finding.
3. Ask the `reviewer` agent to compare the branch with `SPEC.md`. Fix gaps that
   affect correctness or security.
4. List the commits since the last tag and state the version they will produce.
   Check that each commit type is accurate.
5. Tell the user what to look at in `pnpm preview`, what you could not check,
   and what merging will do. Do not push, merge, tag or deploy.
