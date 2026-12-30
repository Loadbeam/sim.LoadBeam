// Tags and GitHub release notes only. Nothing is published to npm, and no
// release commit is pushed back to main.
const preset = "conventionalcommits";

export default {
  branches: ["main"],
  tagFormat: "v$" + "{version}",
  plugins: [
    [
      "@semantic-release/commit-analyzer",
      // A change scoped "site" only touches loadbeam.io, which has no
      // version. scripts/check-scope.mjs keeps the scope to such changes.
      { preset, releaseRules: [{ scope: "site", release: false }] },
    ],
    ["@semantic-release/release-notes-generator", { preset }],
    [
      "@semantic-release/github",
      { successComment: false, failComment: false, releasedLabels: false },
    ],
  ],
};
