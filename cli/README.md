# loadbeam

The command line for [Loadbeam](https://sim.loadbeam.io), an outage simulator
for cloud infrastructure. It runs the same engine as the website, on your own
machine or CI runner. Nothing is sent anywhere.

```sh
npx loadbeam stack.yaml
```

Make a `stack.yaml` in the simulator: run your stacks, choose **Finish**, then
**Export for CI**. It holds the stack you are proposing, your recovery goal and
the failures to test. Each setting has a comment saying what it is and what it
may be, so you can change values in the file and run it again. Every value is
checked as strictly as a share link.

| Option | What it does |
|---|---|
| `--json` | Prints every result and every event with its setting, for scripts and agents |
| `--summary <file>` | Also appends a Markdown table, such as `$GITHUB_STEP_SUMMARY` |
| `--no-color` | Prints without colours, as does setting `NO_COLOR` |

It exits `0` when the stack meets the goal in every failure tested, `1` when it
misses in any, and `2` when the file or the command cannot be used.

## In GitHub Actions

```yaml
- uses: Loadbeam/sim.LoadBeam@v0.7.0
  with:
    stack: stack.yaml
```

The step fails until the stack meets the goal, and adds a table of results to the
job summary. Pinned to a commit instead of a release, it also needs `version`.

Source and licence (FSL-1.1-ALv2): https://github.com/Loadbeam/sim.LoadBeam
