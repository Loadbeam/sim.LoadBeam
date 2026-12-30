<p align="center">
  <a href="https://loadbeam.io/">
    <img src="https://loadbeam.io/brand/loadbeam-grey.svg" width="280" alt="Loadbeam">
  </a>
</p>

<p align="center"><strong>Test a cloud stack against an outage before you build it.</strong></p>

<p align="center">
  <a href="https://www.npmjs.com/package/loadbeam"><img src="https://img.shields.io/npm/v/loadbeam" alt="npm version"></a>
  <a href="https://badge.socket.dev/npm/package/loadbeam/0.11.1"><img src="https://badge.socket.dev/npm/package/loadbeam/0.11.1" alt="Socket Badge"></a>
  <a href="https://github.com/Loadbeam/sim.LoadBeam/actions/workflows/ci.yml?query=branch%3Amain"><img src="https://github.com/Loadbeam/sim.LoadBeam/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI status on main"></a>
  <img src="https://img.shields.io/node/v/loadbeam" alt="Node.js 22.13 or newer">
  <a href="https://github.com/Loadbeam/sim.LoadBeam/blob/main/LICENSE"><img src="https://img.shields.io/badge/licence-FSL--1.1--ALv2-4c66c9" alt="Licence: FSL-1.1-ALv2"></a>
  <a href="https://sim.loadbeam.io/app/"><img src="https://img.shields.io/badge/try_it-sim.loadbeam.io-e0284f" alt="Try it at sim.loadbeam.io"></a>
</p>

`loadbeam` is the command line for [Loadbeam](https://loadbeam.io), an
outage simulator for cloud infrastructure. You give it a stack, a recovery goal
and the failures to test. It breaks the stack with each one, using the same
engine as the website, and tells you whether the stack meets the goal and why.
The full guide is at [loadbeam.io/docs/command-line](https://loadbeam.io/docs/command-line/).

- **Runs on your machine or CI runner.** It makes no network requests and sends
  nothing anywhere. No account, no API key.
- **Made for pipelines and agents.** Exit codes say pass or fail, and `--json`
  gives every result and event.
- **Deterministic.** The same file on the same engine gives the same result
  every time.

```sh
npx loadbeam init                  # write a stack.yaml from a few questions
npx loadbeam run stack.yaml        # run it through its failures
npx loadbeam explain stack.interval  # what a setting means, and its AWS name
```

```text
Goal: recover within 60 s, and keep 99.9% availability.

1 target crashes
   +0.0s  1 target crashes begins
  +33.0s  1 target removed in us-east-1  UnhealthyThresholdCount 2
  The stack recovers in 56 s, 4 s inside the goal. 4,324 failed requests: connection refused. Meets the goal.

Traffic doubles
   +0.0s  Traffic doubles begins
  The stack loses no requests. Meets the goal.

Meets the goal in both failures tested.
```

## Contents

- [Requirements](#requirements)
- [Get a stack file](#get-a-stack-file)
- [The stack file](#the-stack-file)
- [Explain a setting](#explain-a-setting)
- [Run it](#run-it)
- [Try other values](#try-other-values)
- [Exit codes](#exit-codes)
- [JSON output](#json-output)
- [GitHub Actions](#github-actions)
- [Other CI systems](#other-ci-systems)
- [Coding agents](#coding-agents)
- [Upgrades](#upgrades)
- [When a file is refused](#when-a-file-is-refused)
- [Licence](#licence)

## Requirements

Node.js 22.13 or newer, on Linux, macOS or Windows. There's nothing to install:
`npx` downloads it on first use. The package is one file with the engine and its
YAML parser inside, and no dependencies.

To keep a fixed version in a project instead:

```sh
npm install --save-dev loadbeam@0.12.0
npx loadbeam stack.yaml
```

## Get a stack file

Run `npx loadbeam init` in the repository that holds your Terraform. In a
terminal it asks for your regions, traffic, where customers are, the load
balancer, the entry point and the recovery goal; press Enter to keep a default.
Anywhere else, give them as options:

```sh
npx loadbeam init --regions us-east-1,us-west-2 --traffic 2400 \
  --customers us=60,germany=25,japan=15 --entry accelerator --recovery 45
```

It sizes the targets for the traffic, and lists the values you didn't give under
`assumed`, such as `stack.capacity`. Every run warns until you measure them and
delete them from the list. `--out <file>` writes another file, and `--force`
replaces one that exists. The places customers can be are listed by
`npx loadbeam explain load.shares`, and in
[Customer places](https://loadbeam.io/docs/command-line/stack-file/#customer-places).

Or design the stack in [sim.loadbeam.io](https://sim.loadbeam.io/app/), choose
**Finish**, then **Export for CI**, and download `stack.yaml`.

Commit the file next to your infrastructure code. Every setting has a comment
saying what it is and what values it takes.

## The stack file

The file is YAML 1.2 and has seven top-level fields, and an optional eighth, `assumed`. This is the start of a real
export:

```yaml
# The shape of this file. Later releases keep reading it.
apiVersion: loadbeam/v1
# The simulator these results were checked on. If a later one warns that
# results may differ, check them, then change this number.
engine: 5
# The stack to test. Each setting says what it is and what it may be.
stack:
  # Regions: the first is the main one.
  regions:
    - id: us-east-1
      zones: 2
    - id: us-west-2
      zones: 2
  targetsPerZone: 5 # Targets per zone: 1 to 5000
  interval: 30 # Check interval (HealthCheckIntervalSeconds), s: 5 to 60
  unhealthy: 2 # Failures to remove (UnhealthyThresholdCount): 2 to 10
  entry: accelerator # Entry point: failover, latency, accelerator
  # ...one line for each setting
```

| Field | What it holds |
|---|---|
| `apiVersion` | The shape of the file. Always `loadbeam/v1` for now. |
| `engine` | The engine version the results were checked on. See [Upgrades](#upgrades). |
| `stack` | Regions and zones, targets and capacity, auto scaling, the load balancer, health checks, DNS and the entry point. Settings use the AWS name in brackets, so you can match them to your Terraform or CloudFormation. |
| `load` | Requests a second on a normal day (`traffic`), where they come from (`split: worldwide`, or `own` with `shares` by country), the `peak` as a multiple of normal (1 to 20), and `responseKb`. |
| `goal` | `recovery`: the most seconds a failure may last (1 to 270). `availability`: 0.99, 0.999, 0.9995 or 0.9999. |
| `failures` | The failures to test, in this order: |
| `counts` | How many targets, zones or regions the counted failures break. |
| `assumed` | Optional. Settings nobody has measured yet. While any are listed, every run warns. |

| Failure | What happens | Counted |
|---|---|---|
| `target` | Targets crash and refuse connections | Yes |
| `slow` | Targets slow down but keep answering | Yes |
| `zone` | Availability zones go dark | Yes |
| `region` | Whole regions go dark, starting with the main one | Yes |
| `surge` | Traffic doubles | No |
| `certificate` | The TLS certificate expires | No |

Change a value, run the file again, and see what it changes. For example, try
`interval: 10` and watch the target crash recover sooner.

## Explain a setting

`loadbeam explain` says what a setting means, its AWS and Terraform names, the
values it takes and its default, as `kubectl explain` does:

```sh
npx loadbeam explain stack.interval
```

```text
stack.interval: Check interval
  Time between health checks of a target. Shorter finds failures sooner, and
  makes a slow target easier to mistake for a dead one.

  AWS name   HealthCheckIntervalSeconds
  Terraform  aws_lb_target_group, health_check.interval
  Values     5 to 60, in seconds
  Default    30

  Related: stack.unhealthy, stack.timeout
```

Name a section, such as `stack`, to list its settings, or an AWS name, such as
`HealthCheckIntervalSeconds`, to find the setting. `--json` gives the same as
JSON.

## Run it

```sh
npx loadbeam run stack.yaml                       # the events log and a verdict
npx loadbeam run stack.yaml --report report.html  # also write the HTML report
npx loadbeam run stack.yaml --json                # every result as JSON
npx loadbeam run stack.yaml --summary report.md   # also append a Markdown table
```

`npx loadbeam stack.yaml` is the same as `npx loadbeam run stack.yaml`, so
older pipelines keep working.

| Option | What it does |
|---|---|
| `--report <file>` | Also writes the report: one HTML page with the verdict, the SLO for each failure, what the stack did and the setting behind it, the traffic, the configuration and the cost. It works offline and prints |
| `--json` | Prints the results as JSON instead of text |
| `--summary <file>` | Also appends a Markdown table of results to the file, such as `$GITHUB_STEP_SUMMARY` |
| `--no-color` | Prints without colours. Colour is also off when output isn't a terminal, or when `NO_COLOR` is set |
| `--version` | Prints the command's version and its engine |
| `--help` | Prints the options |

The events log comes from the engine. Each line is something that happened, and
the setting that caused it, such as `UnhealthyThresholdCount 2`. Nothing in it
is guessed.

## Try other values

Change values for one run without editing the file, compare several, and keep
the ones that meet the goal. Name each setting by its path in the file, such as
`stack.interval` or `load.traffic`.

| Option | What it does |
|---|---|
| `--set <path>=<value>` | Uses this value for the run. Repeat it for more |
| `--vary <path>=<values>` | Runs once for each value: `3..6`, `5..30:5` or `10,30`. Repeat it to try every combination, up to 100 runs |
| `--save [run]` | Saves values that meet the goal to the file, keeping its comments. With `--vary`, the run's number or `best` |
| `--out <file>` | Saves to another file instead. `--out -` prints the stack file |
| `-f <file>` | Names the stack file with a flag |

```sh
npx loadbeam run stack.yaml --vary stack.interval=10,30 --vary stack.targetsPerZone=8..14:2
```

```text
8 runs, each testing 3 failures.
Best: #3, the cheapest that meets the goal in every failure.

 #  interval  targetsPerZone  Goal        Recovers     Failed  Per month
 1  10        8               misses 2/3     never  2,157,362     $5,339
 2  10        10              misses 2/3     never    182,081     $5,815
 3  10        12              meets           30 s     45,960     $6,292
 ...
```

In a terminal it then asks which run to save; Enter saves the best. In a script
or CI, add `--save best` or a run's number. A run that misses the goal is never
saved, so the file you commit always meets its goal. With `--vary`, the exit
code is `0` when at least one run meets the goal.

## Exit codes

| Code | Meaning |
|---|---|
| `0` | The stack meets the goal in every failure tested |
| `1` | It misses the goal in at least one |
| `2` | The file or the command can't be used, or the run stopped |

Only a missed goal exits with `1`, so a pipeline can tell a weak stack from a
broken file.

## JSON output

`--json` prints one object to standard output. Warnings and messages, such as
what `--set` changed or what `--save` wrote, go to standard error, so the JSON
is always clean to parse.

```json
{
  "loadbeam": "0.12.0",
  "engine": 5,
  "goal": { "recoverySeconds": 60, "availability": 0.999 },
  "passed": true,
  "failures": [
    {
      "id": "target",
      "name": "1 target crashes",
      "met": true,
      "outcome": "Recovers in 56 s",
      "recoverySeconds": 56,
      "failedRequests": 4324,
      "failedByReason": { "connection refused": 4324 },
      "errorBudgetUsed": 0.001645,
      "errorBudgetGoneAfterSeconds": null,
      "cannotHappen": null,
      "events": [
        { "at": 0, "text": "1 target crashes begins", "setting": null },
        { "at": 33, "text": "1 target removed in us-east-1", "setting": "UnhealthyThresholdCount 2" }
      ]
    }
  ]
}
```

| Field | Meaning |
|---|---|
| `passed` | Whether every failure met the goal, the same as exit code `0` |
| `met` | Whether this failure met the goal |
| `recoverySeconds` | How long until the stack stayed recovered, or `null` if it never did |
| `failedRequests`, `failedByReason` | Requests that failed, in total and by reason |
| `errorBudgetUsed` | The share of the month's error budget this failure used, from 0 to 1 or more |
| `errorBudgetGoneAfterSeconds` | When the budget ran out during the failure, or `null` |
| `cannotHappen` | Why the failure can't happen to this stack, such as an expiring certificate when ACM renews it, or `null` |
| `events[].at` | Seconds after the failure began |
| `events[].setting` | The setting behind the event, or `null` |

For example, to list the failures that missed:

```sh
npx loadbeam stack.yaml --json | jq -r '.failures[] | select(.met | not) | .name'
```

## GitHub Actions

This repository is also an action. It sets up Node.js, runs the `loadbeam`
published with that release, fails the step when the goal is missed, and adds
a table of results to the job summary. With `report: true`, it also keeps the
HTML report as the run's `loadbeam-report` artifact.

```yaml
name: Resilience
on: pull_request

permissions:
  contents: read

jobs:
  loadbeam:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
        with:
          persist-credentials: false
      - uses: Loadbeam/sim.LoadBeam@v0.12.0
        with:
          stack: stack.yaml
          report: true
```

| Input | Required | Meaning |
|---|---|---|
| `stack` | Yes | The path to the stack file |
| `report` | No | `true` uploads the HTML report as the run's `loadbeam-report` artifact, even when the goal is missed |
| `report-name` | No | The artifact's name, `loadbeam-report` by default. Each run of the action in a workflow run needs its own, such as one per matrix job |
| `version` | Only when pinned to a commit | The `loadbeam` version to run, such as `0.12.0` |

Pinned to a release tag, the action always runs the same engine, so a passing
pull request can't start failing because the simulator changed. To pin to a
commit SHA instead, which is safer against a moved tag, also give `version`:

```yaml
- uses: Loadbeam/sim.LoadBeam@<commit-sha> # v0.12.0
  with:
    stack: stack.yaml
    version: 0.12.0
```

Dependabot can keep it up to date. Each upgrade arrives as its own pull request,
so you'll see straight away if a new engine changes your results.

## Other CI systems

Any runner with Node.js 22.13 works. Pin the version so results don't change
under you:

```yaml
# GitLab CI
loadbeam:
  image: node:24
  script:
    - npx --yes loadbeam@0.12.0 stack.yaml --report report.html
  artifacts:
    when: always
    paths:
      - report.html
```

```groovy
// Jenkinsfile, with the Docker Pipeline plugin
pipeline {
  agent { docker { image 'node:24' } }
  // npm needs a cache it can write, whatever user the agent runs as.
  environment { npm_config_cache = "${WORKSPACE}/.npm" }
  stages {
    stage('Loadbeam') {
      steps {
        sh 'npx --yes loadbeam@0.12.0 stack.yaml --report report.html'
      }
      post {
        always {
          archiveArtifacts artifacts: 'report.html', allowEmptyArchive: true
        }
      }
    }
  }
}
```

```sh
# Anywhere else
npx --yes loadbeam@0.12.0 stack.yaml
```

The job fails on exit code `1` or `2`, like any other check.

## Coding agents

Agents that can run commands, such as Claude Code or GitHub Copilot's agent,
use `loadbeam` as it is, the way an engineer does: read what a setting means,
try values, compare the results and keep the best. Nothing asks a question
unless both ends are a terminal. A server for agents without a shell is planned.

- Run with `--json` and read `passed`, then each failure's `met`, `outcome` and
  `events`.
- `events[].setting` names the setting behind each event, which tells the agent
  what to change. `loadbeam explain <setting> --json` gives the values it takes.
- `--vary <setting>=<values> --json` compares values, and `--save best` keeps
  the best run that meets the goal.
- Exit code `2` means the file is wrong. The message on standard error names the
  field and the values it accepts.
- Results are deterministic, so a change in output always comes from a change
  in the file or the engine.

## Upgrades

Your `stack.yaml` lives in your repository, so upgrades are designed never to
make you export it again and lose its history. This works like Kubernetes
manifests.

- **A new engine** never refuses your file. If the file's `engine` is older, you
  see a warning:

  ```text
  stack.yaml was checked on engine 5. This is engine 6, so results may differ. When they look right, set engine: 6 in stack.yaml.
  ```

  Check the results, then change that one line.
- **A new setting** is optional: a file without it runs with the default. A
  file that has it needs a `loadbeam` that knows it, such as `assumed`, which
  needs 0.12.0 or later.
- **A renamed or removed setting** gets a new `apiVersion`. The old one keeps
  working, with a warning naming the replacement, for at least three minor
  releases and six months. `loadbeam migrate` will rewrite the file in place,
  keeping your values and comments, so the change is an ordinary diff.
- **Warnings never change the exit code.**

## When a file is refused

The file is checked as strictly as a Loadbeam share link, because a typo that's
quietly ignored would test a different stack from the one you meant. The run
stops with exit code `2` and a message that names the field and what it must be:

```text
stack.yaml is not valid: stack.interval must be a number from 5 to 60.
```

It refuses:

- unknown fields, at any level, which is usually a typo;
- a value out of range, or not one of the listed choices;
- a key written twice;
- YAML aliases (`&` and `*`), merge keys (`<<`) and tags (`!!`);
- a file that declares an older YAML version, or one over 64 KB;
- failures out of order, or listed twice;
- `custom` failures, which the simulator builds from two stacks, so a one-stack
  file can't hold them;
- an `apiVersion` newer than the command knows. Upgrade `loadbeam` to run it.

Values are read as YAML 1.2, so words such as `off`, `yes` and `no` stay words.

## Licence

[FSL-1.1-ALv2](https://github.com/Loadbeam/sim.LoadBeam/blob/main/LICENSE): free
to use, change and run at work, including in your CI. You can't sell it or offer
it as a competing product. Each release becomes Apache-2.0 two years after it
comes out.

The source, the engine and every vendor rule it uses are public at
[github.com/Loadbeam/sim.LoadBeam](https://github.com/Loadbeam/sim.LoadBeam).
Report a bug in [Issues](https://github.com/Loadbeam/sim.LoadBeam/issues), or
suggest an idea in
[Discussions](https://github.com/orgs/Loadbeam/discussions).
