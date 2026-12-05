---
id: rq1
title: Can the agent tell what shoppers are confused about?
summary: We want the agent to read shopper chats and correctly spot which product page leaves people asking the same thing.
kind: question
status: proposed
parent: null
rq: [RQ1]
component: agent
created: 2026-12-05
updated: 2026-12-05
---

**In technical terms:** tag each conversation into (product, topic) pairs (6 topics + none), count distinct customers per pair, fire at a threshold, then diagnose one fix from the conversations, product page, merchant rules and earlier attempts.

## Question

We want the agent to read shopper chats and correctly spot which product page leaves people asking the same thing.

## Why it matters

Every later step depends on it: a wrong tag or a threshold that fires too early or too late means the loop fixes the wrong page or misses the real problem.

## Notes
