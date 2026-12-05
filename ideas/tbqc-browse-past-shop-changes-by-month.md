---
id: tbqc
title: Browse past shop changes by month
summary: A merchant can pick a month and see what the agent tried and how each attempt turned out.
kind: idea
status: tested
parent: build
owner: wing-yi
component: web
code: [web/components/loop-history.tsx]
issue: 28
created: 2026-12-05
updated: 2026-12-05
---

**In technical terms:** Group recorded loop attempts by proposal creation time in the shop's Malaysia time zone. Match A/B results to proposals by ID so each attempt appears once.

## Idea

Open history from Agentic Loop. Start with the current month and let the merchant choose an earlier month, scroll the attempts and expand one to inspect the change and its outcome.

## Why

A merchant investigating an older change can find it by date, even when newer loops concern the same product.

## How we could try it

Browse two months of demo records, inspect a blocked change and compare it with a past A/B decision. Check a proposal near midnight on the first of a month against the date displayed in Malaysia.

## Findings

- 2026-12-05: In the demo, the calendar showed 2 December attempts and 6 November attempts. At 375 pixels wide the list scrolled without horizontal overflow, and both the blocked rule and the earlier A/B decision opened.
