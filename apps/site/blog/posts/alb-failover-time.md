---
title: How long does an ALB take to stop sending traffic to a dead target?
description: With AWS's default health checks, an Application Load Balancer keeps sending requests to a crashed target for close to a minute. Two settings decide it, and changing them adds nothing to the bill.
date: 2027-01-01
author: Mrudul Kandoth
topic: Load balancing
cover: alb-failover-time.svg
coverAlt: An ALB sends requests to twelve targets in three zones. One has crashed and still gets requests.
stack: alb-failover-time.yaml
proposed:
  - stack.interval=10
watch: 1 target crashes, with AWS's default checks on Current and a 10 s interval on Proposed.
---

When a target behind an Application Load Balancer crashes, the load balancer doesn't know yet. It keeps sending that target its share of requests, and every one of them fails, until health checks mark the target unhealthy. How long that takes is set by two numbers in the target group, and with AWS's defaults it is close to a minute.

## The two settings that decide it

A target group checks each target on a schedule, and removes a target only after several checks in a row have failed:

- **Check interval** (`HealthCheckIntervalSeconds`): the time between checks. The default is 30 seconds, and it can be set from 5 to 300.
- **Unhealthy threshold** (`UnhealthyThresholdCount`): how many failed checks in a row remove a target. The default is 2, and it can be set from 2 to 10.

A crash can land anywhere between two checks, so the wait is at most the interval times the threshold. With the defaults that is 30 × 2, up to 60 seconds of requests sent to a target that isn't there.

Here is how the interval alone moves it, with the threshold left at 2:

```chart
stack.interval=5,10,15,30
```

The check timeout (`HealthCheckTimeoutSeconds`, 5 seconds by default) matters less here. In this crash the target refuses connections, so each check fails at once. A target that stops answering altogether makes each check wait out the timeout, and a slow target is a story for another post.

## Every node decides on its own

An ALB is several nodes, one in each zone you enable, and AWS's guide says each node checks the health of each target. So the nodes can reach their verdict at different moments: some stop sending traffic to the dead target while others are still counting failures. Loadbeam models it this way, and requests keep failing until the last node has removed the target. That is why recovery takes longer than the first removal in the simulator's event log.

## What the defaults cost

Take one region with three zones, serving 1,000 requests a second, with three targets in each zone, as `loadbeam init` sizes it. The goal is to recover within 30 seconds. One target crashes.

With AWS's defaults, the stack recovers in {{recovery:current}} and fails {{failed:current}} requests, so it {{goal:current}}. Change only the interval, to 10 seconds, and it recovers in {{recovery:proposed}} with {{failed:proposed}} failed requests: it {{goal:proposed}}.

The bill doesn't change: {{cost:current}} a month with the defaults and {{cost:proposed}} with 10 seconds, at AWS list prices. An ALB is billed by the hour and by load balancer capacity units, measured in new connections, active connections, bytes processed and rule evaluations. Health checks aren't one of them.

## Every combination

Here is the same crash with each interval from 5 to 30 seconds and thresholds of 2, 3 and 5, the table `loadbeam run --vary` prints:

```vary
stack.interval=5,10,15,30
stack.unhealthy=2,3,5
```

Each extra failure in the threshold adds about one interval to the recovery, and failed requests grow with it. At a 5 second interval Loadbeam lowers the timeout to 4 seconds, so the timeout stays shorter than the interval.

## Shorter isn't free of trade-offs

A shorter interval finds failures sooner, but it has two costs of its own.

- **More health check traffic.** Every node checks every target, so a 10 second interval sends three times the checks of a 30 second one. Keep the health check path cheap: a page that answers without calling the database.
- **Slow looks like dead.** With a short interval and a low threshold, a target that is only slow for a moment can be taken out. Taking it out moves its requests onto the others, which can then slow down in turn.

An interval of 10 seconds with a threshold of 2 or 3 is a reasonable place to start. Whatever you pick, test it against the failures you care about rather than reasoning it out.

## Run it yourself

The [Loadbeam CLI](/cli/) makes the same stack and prints the same table, with the simulator's engine:

```bash
npx loadbeam@latest init --regions us-east-1 --zones 3 --traffic 1000 --shares us-east=100 --balancer ALB --entry alias --recovery 30 --availability 0.999 --failures target
npx loadbeam@latest run --vary stack.interval=5,10,15,30 --vary stack.unhealthy=2,3,5
```

`init` leaves the peak and each target's capacity at their defaults and says so, as you haven't measured them. The numbers here use the same defaults. You can also [download the stack file](stack) instead of running `init`.

For your own service, run `npx loadbeam init` without the options and answer its questions. Its results are for your stack, so they'll differ from these.

Or [open this crash in the simulator](simulator) and watch both stacks side by side: the defaults on Current, a 10 second interval on Proposed.
