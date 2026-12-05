---
id: tmf7
title: Three customers asking is enough to act on
summary: "We expect the agent to catch more real page problems, with few false alarms, if it acts after three customers ask instead of five."
kind: hypothesis
status: proposed
parent: rq1
rq: [RQ1]
component: agent
created: 2026-12-05
updated: 2026-12-05
---

**In technical terms:** SHLOOP_THRESHOLD (default 5 distinct customers per (product, topic)) trades recall against false triggers; 3 may raise recall on the seeded confusions without many spurious proposals.

## Claim

Threshold 3 finds more of the seeded page problems than threshold 5, with at most one extra false trigger per pack.

## Why we think so

Small shops get few chats per product, so five distinct askers may never arrive for a real problem.

## Test

Replay the same pack's conversations at thresholds 3 and 5 and compare against the answer key (scored outside the app, never in a prompt). Killed if threshold 3 adds no true problems or adds two or more false triggers.

## Findings
