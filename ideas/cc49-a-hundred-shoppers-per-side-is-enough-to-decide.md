---
id: cc49
title: A hundred shoppers per side is enough to decide
summary: We expect a hundred simulated shoppers on each side of a test to be enough to tell a better page from a worse one most of the time.
kind: hypothesis
status: proposed
parent: rq2
rq: [RQ2]
component: abtest
links:
  - {rel: related, to: tmf7, note: "a lower threshold sends more, smaller-effect fixes to A/B"}
created: 2026-12-05
updated: 2026-12-05
---

**In technical terms:** SHLOOP_BUYERS_PER_ARM = 100 finished shoppers per arm at look 1 (200 at look 2), p < 0.025 per look; check power for the effect sizes our fixes produce.

## Claim

With 100 shoppers per arm, the first look reaches a promote/demote decision for most fixes that truly change the asking rate by 10 points or more.

## Why we think so

Clarity fixes change a binary outcome (did the shopper ask?) by large amounts in the scripted scenarios.

## Test

Run npm run ab:description several times with different seeds at 100 and 200 per arm; count how often each look decides correctly. Killed if look 1 holds more than half the time on known-good fixes.

## Findings
