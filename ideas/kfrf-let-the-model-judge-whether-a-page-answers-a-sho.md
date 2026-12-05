---
id: kfrf
title: Let the model judge whether a page answers a shopper
summary: "Instead of matching keywords, ask the model whether a product description really answers each simulated shopper's question."
kind: idea
status: proposed
parent: rq4
rq: [RQ4]
component: abtest
created: 2026-12-05
updated: 2026-12-05
---

**In technical terms:** POST /api/experiments/page-answers uses the model when SOCLAAS_API_KEY is set, else keyword rules; compare the two judges against hand-labelled page/need pairs.

## Idea

Keep both judges and measure how often each agrees with a human label.

## Why

Keyword rules reward pages that repeat words, not pages that answer; that would bias every clarity test.

## How we could try it

Label 30 (description, need) pairs by hand; run both judges; report agreement.

## Findings
