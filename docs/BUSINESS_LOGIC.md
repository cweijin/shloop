# How Shloop learns from buyer questions

Shloop helps a small seller answer a recurring question once, on the product page, so future shoppers can decide without waiting for a chat reply. A repeated question earns a closer look. A change earns a permanent place on the page only when shoppers respond better and the seller’s rules hold.

This document describes the intended product behavior. The [engineering plan](SKELETON.md) maps the loop to modules and identifies work for the hackathon build.

## 1. Identify what buyers need

Read the whole conversation to identify the product and the doubt. Group conversations by **product and topic**, even when buyers phrase the question differently. The default trigger is **five distinct customers** in the same group. Five follow-ups from one customer count as one.

| What the buyer asks | What Shloop considers |
| --- | --- |
| “Is this one item or a set of two?” | Clarify the product name using the catalog quantity. |
| “What’s it made of?” or “How do I wash it?” | Add the missing material or care information to the description or FAQ. |
| “Can I exchange it if it doesn’t fit?” | Draft clearer wording from the seller’s exchange policy. |
| “Can I swap the colour of one item in this set?” | Check whether the seller allows the choice before proposing a bundle option. |
| “Can I buy these two products together?” | Consider a new bundle of items the shop already sells. |
| “Do you sell this in kids’ sizes?” | If the shop does not stock that size, record the request on the seller’s demand list. The page-change workflow ends here. |

## 2. Propose one change and check it

For a group that reaches the threshold, compare the buyers’ words with the current page, catalog facts, seller rules and previous attempts for that product. Quote the conversations that support the diagnosis, identify the gap, and propose one change with a testable prediction. For example, adding the catalog’s care instructions should reduce the share of shoppers who need to ask how to wash the item.

The model can draft wording. Product claims must be supported by catalog facts or seller policy. Prices come from the catalog, and any bundle price or discount must be calculated from catalog prices and the seller’s rules.

| Check | What happens |
| --- | --- |
| Hard seller rules | Block any change that violates a rule. Examples include changing a protected price, exceeding a discount limit, breaking a naming rule or bundling an excluded item. |
| Plain-language house rules | The seller can set or edit instructions such as “never promise a delivery date.” This check can block an otherwise eligible draft. It cannot override a hard rule. |
| Automatic testing | Every supported proposal that passes both checks enters an A/B test automatically. This includes creating a new bundle SKU, changing bundle choices and clarifying page or policy text. For a new SKU, the loop verifies the component products, calculates the price from the catalog and checks the seller’s price floor and discount cap. |

If buyers repeatedly ask for a swap the seller forbids, the proposed option is blocked. Shloop can instead propose wording that explains the existing restriction. That wording goes through the same checks and a test of its own.

## 3. Test the change with shoppers

Test one change per product at a time. Split shopper sessions approximately 50/50. Group A sees the current page and group B sees the proposed version. A shopper stays in the same group for the session. Compare the groups once each has reached its configured number of finished sessions. A session finishes when the shopper buys or leaves.

| Change | Primary measure | Better outcome for B |
| --- | --- | --- |
| Wording or FAQ | Question rate = sessions with at least one question ÷ sessions in the group | Lower question rate |
| Bundle or option | Purchase conversion = sessions with a purchase ÷ sessions in the group | Higher conversion |

Check the primary measure alongside the seller’s guardrails. For example, if fewer shoppers ask because more leave without buying, a drop in sales can block promotion even though the question rate improved.

## 4. Decide what stays live

| Evidence | Decision |
| --- | --- |
| B is clearly better under the configured decision rule and meets the guardrails | **Promote.** Publish B for everyone and save a new version with the reason for the change. The seller can roll back to an earlier version. |
| B improves the primary measure but breaches a guardrail | **Keep A live.** Record which guardrail blocked promotion. |
| B is clearly worse | **Drop.** End the test and keep A live. |
| The result is inconclusive | **Hold.** Collect more sessions. If the extended test is still inconclusive, finish with A live. |

Record the evidence, proposal, rule checks, experiment result and decision. If the same doubt persists, the next diagnosis uses that history to see what was tried and why it was kept or dropped.

## How the seller follows a decision

The **Business overview** shows visits, sales and questions. From **Buyer questions**, the seller can inspect the conversations behind a recurring doubt. **AI suggestions** shows the proposed edit, its validation result and its experiment status. **A/B tests** shows outcomes for each group and the verdict. **Products** shows saved page versions and lets the seller roll back. **Shop events** shows shopper activity as it happens.

## What the demo establishes

The hackathon demo uses simulated shoppers. Each arrives with a specific need and reads the assigned page. A shopper who finds the answer decides whether to buy. A shopper whose question remains open can ask or leave. These sessions exercise the same decision process intended for real traffic. Whether simulated behavior predicts real purchases remains an open question.

The team tracks that question alongside diagnosis accuracy, the effect of page edits and the safety of unattended operation in the [idea tree](../ideas/README.md).
