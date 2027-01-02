---
title: "Route 53 failover or latency routing: what happens when a region goes down"
description: Failover and latency routing recover from a lost region at the same speed, because both wait on the same health checks and DNS caches. What differs is how many of your customers notice.
date: 2027-01-01
author: Mrudul Kandoth
topic: DNS
cover: route-53-failover-vs-latency.svg
coverAlt: Customers move from a lost us-east-1 to eu-central-1.
stack: route-53-failover-vs-latency.yaml
proposed:
  - stack.entry=latency
watch: Lose us-east-1, with failover routing on Current and latency routing on Proposed.
---

You run in two AWS regions and put Route 53 in front. Then one region goes down. Failover routing and latency routing both move your customers to the region that is left, and they take the same time to do it. The difference is who was in the lost region in the first place.

## How each policy picks a region

**Failover routing** has a primary record and a secondary one. Route 53 answers with the primary while it is healthy, and with the secondary only when the primary is unhealthy and the secondary isn't. If both are unhealthy, it answers with the primary.

**Latency routing** has one record per region. Route 53 answers each client with the region that gives it the lowest latency, from latency data AWS collects over time. When a region's record is unhealthy, Route 53 skips it and answers with the next best region that is healthy.

So in normal times, failover sends every customer to one region, and latency splits them by where they are. That split is what decides how many of them a lost region reaches.

## How Route 53 learns a region is down

Both policies rely on the same two steps before a client moves.

1. **Route 53 sees the endpoint fail.** Each record here has its own Route 53 health check on its region's load balancer. Health checkers in many locations check it every 30 seconds, or every 10 with fast checks, which cost more. The interval is set when a health check is created and can't be changed later, so moving to fast checks means a new health check. A checker marks the endpoint unhealthy after a number of failures in a row, 3 by default. Route 53 treats the endpoint as healthy while more than 18% of checkers say so, and the checkers don't run in step.
2. **Clients forget the old answer.** Resolvers and clients cache a DNS answer until its TTL runs out, so they keep sending requests to the lost region until then.

Detection plus the TTL is how long a client can keep going to the lost region, whichever policy you choose.

With failover routing and the default checks, here is what the TTL alone does to this outage:

```chart
stack.ttl=10,30,60,120,300
```

The records here are CNAMEs rather than aliases for one reason: an alias record to a load balancer takes the load balancer's TTL of 60 seconds, and these examples change the TTL. Alias queries to a load balancer are free, and with Evaluate Target Health on, an alias record follows the health of the load balancer's target groups instead of a Route 53 health check.

## The same outage, both ways

Take two regions, us-east-1 and eu-central-1, with three zones each. 60% of customers are in the eastern US and 40% in Germany. The checks and TTL are the defaults: a 30 second interval, a threshold of 3 and a 60 second TTL. The goal is to recover within two minutes. Then us-east-1 goes down.

- **Failover**, with us-east-1 as primary, recovers in {{recovery:current}} and fails {{failed:current}} requests. It {{goal:current}}.
- **Latency** recovers in {{recovery:proposed}} and fails {{failed:proposed}} requests. It {{goal:proposed}}.

The recovery time is the same, because it is the same health check and the same TTL. Latency fails fewer requests because the customers in Germany were using eu-central-1 all along and never noticed. With failover, they were in us-east-1 with everyone else.

The two cost about the same: {{cost:current}} a month for failover and {{cost:proposed}} for latency, at AWS list prices, with the same servers in both regions. Latency costs a little more because Route 53 bills latency queries at a higher rate than standard ones.

## What sets the recovery time

Neither policy meets the two-minute goal. Here is the same outage with each policy, three TTLs, and standard or fast health checks, as `loadbeam run --vary` prints it:

```vary
stack.entry=failover,latency
stack.ttl=10,60,300
stack.recordInterval=10,30
```

Read it in pairs: each failover row has a latency row with the same recovery time and fewer failed requests. The TTL and the check interval move the recovery time. The routing policy doesn't.

A long TTL is the slowest part. At 300 seconds, clients hold on to the lost region for minutes after Route 53 has stopped sending them there. A short TTL costs more, because resolvers ask Route 53 more often and queries to a CNAME are billed. Fast checks cost more too. The table's last column shows by how much for this traffic.

One caution: these runs assume every client honours the TTL. In the real world some resolvers and clients keep an answer longer, so recovery can have a longer tail than any TTL suggests.

## Which to choose

If both regions serve customers day to day, latency routing limits a regional outage to the customers near it. If the second region is a standby, or your data can only be written in one region at a time, failover keeps every customer on the primary until it fails. Either way, the settings that decide how long an outage lasts are the TTL and the health checks, not the policy.

## Run it yourself

The [Loadbeam CLI](/cli/) makes the same stack and prints the same table:

```bash
npx loadbeam@latest init --regions us-east-1,eu-central-1 --zones 3 --traffic 1000 --shares us-east=60,germany=40 --balancer ALB --entry failover --recovery 120 --availability 0.999 --failures region
npx loadbeam@latest run --vary stack.entry=failover,latency --vary stack.ttl=10,60,300 --vary stack.recordInterval=10,30
```

`init` leaves the peak and each target's capacity at their defaults and says so, as you haven't measured them. The numbers here use the same defaults. You can also [download the stack file](stack) instead of running `init`.

For your own service, run `npx loadbeam init` without the options and answer its questions. Its results are for your stack, so they'll differ from these.

Or [open this outage in the simulator](simulator), with failover on Current and latency routing on Proposed, and watch where each customer goes.
