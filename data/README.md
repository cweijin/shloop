# Kabus Travel Wear datasets

Use `winter_train` to develop the store improvement loop and `winter_test` to evaluate the frozen version. Both contain synthetic English and Malay buyer conversations for the same winter-wear shop in Puchong, Malaysia. September and October 2026 are training months. November 2026 is a fresh held-out month. The manifest gives the inclusive local dates and file paths relative to `data/`. [Split manifest](splits/winter_2026.json)

## Three-month split

| Period in Malaysia | Pack | Conversations / distinct buyers | Buyer messages | Shopping visits | Events |
| --- | --- | ---: | ---: | ---: | ---: |
| 1–30 September, train | `winter_train` | 333 | 399 | 2,976 | 8,945 |
| 1–31 October, train | `winter_train` | 333 | 399 | 2,976 | 8,955 |
| 1–30 November, test | `winter_test` | 333 | 399 | 2,976 | 9,094 |
| **Total** | | **999** | **1,197** | **8,928** | **26,994** |

Each month has 267 single-question conversations and 66 with a follow-up. Each buyer opens one conversation, so a follow-up gives the agent additional evidence from the same person. Visits cover all 91 local dates. Timestamps on disk use UTC.

### What the loop can learn

The schema has **five issue topics plus `none`**. Counts below use conversations, with each conversation assigned to the case of its opening message. Percentages use the split total. The four recurring product requests account for **249 of 666 training conversations** and **143 of 333 test conversations**. Each of the four groups reaches five distinct buyers within every month.

| Expected topic | Buyer situation | Sep | Oct | Train share | Nov test (share) |
| --- | --- | ---: | ---: | ---: | ---: |
| `product_description_misleading` | The Thermal Crew Top description leaves warmth and layering unclear | 35 | 40 | 11.3% | 43 (12.9%) |
| `product_name_misleading` | “Head-to-Toe” suggests a jacket might be included in the set | 27 | 32 | 8.9% | 33 (9.9%) |
| `bundle_swap` | The buyer wants the Thermal Duo's second top in navy | 30 | 34 | 9.6% | 36 (10.8%) |
| `bundle_offer` | The buyer wants one pair of long johns and two pairs of crew socks as a set | 23 | 28 | 7.7% | 31 (9.3%) |
| `policy_misleading` | The buyer asks when the delivery clock starts or which regional window applies | 25 | 24 | 7.4% | 24 (7.2%) |
| `none` · missing item | The buyer asks for an unlisted item, such as snow boots. The product link is null. | 21 | 25 | 6.9% | 26 (7.8%) |
| `none` · routine | The buyer asks for a listed price, quantity total, budget check or SKU | 172 | 150 | 48.3% | 140 (42.0%) |
| **Total** | | **333** | **333** | **100%** | **333 (100%)** |

### Files and joins

The two packs have the same schema. Run the agent on the buyer messages. The transcripts and event stream let teammates reconstruct the shopping session. Offline labels provide the answer key for scoring.

| Table | Rows, columns and joins | Training | Test |
| --- | --- | --- | --- |
| Store | One merchant. `id`, `name`, `city`, `currency` | [Store](packs/winter_train/store.json) | [Store](packs/winter_test/store.json) |
| Products | 18 catalog entries including 4 bundles. `id`, `name`, `category`, `description`, `price`, `facts`, `options`, `faq` and optional `bundle.items`. Each component links to a product and quantity. | [Products](packs/winter_train/products.json) | [Products](packs/winter_test/products.json) |
| Policies | 5 merchant-approved policies. `id`, `title`, `text` | [Policies](packs/winter_train/policies.json) | [Policies](packs/winter_test/policies.json) |
| Rules | One configuration. `priceFloor`, `maxBundleDiscountPct`, `bannedClaims`, `needsApproval`, `decision`, `merchantNotes` | [Rules](packs/winter_train/rules.json) | [Rules](packs/winter_test/rules.json) |
| Messages | One row per buyer turn. `id`, `enquiryId`, `customerId`, `productId`, `text` and `at`, sorted by time. | [798 messages](packs/winter_train/messages.json) | [399 messages](packs/winter_test/messages.json) |
| Enquiries | One conversation. `id`, `customerId`, `sessionId`, `productId`, `turns[]`. Each turn has `role`, `text`, `at`. Buyer turns also have `messageId` and `eventId`. | [666 enquiries](replay/winter_train/enquiries.json) | [333 enquiries](replay/winter_test/enquiries.json) |
| Events | One JSON object per line. `id`, `sessionId`, `experimentId`, `arm`, `type`, `productId`, `value`, `at`, with `text` for asks or `reason` for departures. | [17,900 events](replay/winter_train/events.jsonl) | [9,094 events](replay/winter_test/events.jsonl) |
| Labels | One expected tag per buyer turn. `messageId` joins to the public message, `topic` and `productId` give the expected prediction, and `case` distinguishes the two `none` cases. | [798 training labels](_truth/winter_train/labels.json) | [399 test labels for offline scoring](_truth/winter_test/labels.json) |

A buyer turn, its message and its `ask` event all carry the same text and timestamp. Pick one ingestion path to count the interaction once. For a customer-level trigger, count distinct `customerId` values per product and topic.

### Assumptions and use of the holdout

- The catalog, merchant facts and five policies stay fixed across all three months. Treat the policies as correct. Delivery questions are spread across catalog pages and stay below five distinct buyers per product and policy topic in each split.
- Catalog membership defines availability. A historical purchase records one catalog item at its listed MYR price. The new-bundle case has a component total of RM83.00. The rules cap discounts at 20% and allow all validated patch types, including new bundles, to enter testing automatically.
- Monthly case counts are designed for the proof of concept. Buyer wording comes from separate training and test question families with travel destinations, products and basket details filled in. Related questions can sound similar. The sample measures performance on this catalog and set of issues.
- The catalog IDs match across splits. Buyer, enquiry, message, session and event IDs are disjoint. The checker also compares every buyer turn after normalizing Unicode, case, punctuation and whitespace. November test questions are distinct from both training months and the published November demo.
- Historical sessions have null experiment and arm IDs. Traffic outcomes are sampled before any edits. Use these records for baseline rates and replay. Measuring the effect of a change requires a new experiment.

### Load, replay and score

From the repository root, start a fresh server for training. Set `SHLOOP_PACK=winter_test` and use a new state directory when evaluating the frozen agent. Both packs use store ID `kabus`, so separate state directories keep run history isolated.

```sh
SHLOOP_PACK=winter_train SHLOOP_STATE_DIR="$(mktemp -d)" npm run dev:server
```

From a second terminal, pass the same pack name to send the chronological buyer feed in batches of 80.

```sh
python3 - winter_train <<'PY'
import json
import sys
from pathlib import Path
from urllib.request import Request, urlopen

pack = sys.argv[1]
messages = json.loads(Path("data/packs", pack, "messages.json").read_text())
for start in range(0, len(messages), 80):
    batch = messages[start:start + 80]
    request = Request("http://localhost:3000/api/agent/messages",
                      data=json.dumps(batch).encode(),
                      headers={"Content-Type": "application/json"})
    with urlopen(request) as response:
        print(batch[0]["id"], batch[-1]["id"], response.status)
PY
```

Use training labels for development. Freeze the agent and its thresholds before replaying November. Save the predictions from `GET /api/agent/tags` and then join to the November labels by `messageId` offline. For exact turn accuracy, count a turn as correct when its predicted set of `(topic, productId)` pairs equals the single expected pair. Count missing predictions as misses and use all 399 buyer turns as the denominator. Keep the contents of `_truth/` outside the app and model prompts.

The checked-in build uses seed 42. From the repository root, regenerate the observations and verify joins, dates, issue mix, split isolation and byte-for-byte reproducibility.

```sh
python3 data/tools/build_winter_split.py
python3 data/tools/check_winter_split.py
npx tsx --tsconfig server/tsconfig.json data/tools/check_winter_contracts.mts winter_train
npx tsx --tsconfig server/tsconfig.json data/tools/check_winter_contracts.mts winter_test
```

## Starter dataset and single-month demo

Kabus Travel Wear is a synthetic winter-wear shop in Puchong, Malaysia. This pack gives the team one question to follow from a buyer's message to a possible store edit. The Thermal Crew Top page describes the seams and packaging. Six buyers ask how warm it is. The merchant's catalog says it is a light base layer and explains when to add a mid layer and jacket. A proposed description edit can draw on that fact, and a later experiment can measure whether fewer buyers need to ask.

For the hackathon demo, select `SHLOOP_PACK=winter_demo`. Its 133 buyer messages cover four recurring store requests across 992 visits from 1–30 November 2026. The pack guide includes the schema, issue proportions, trigger examples and replay commands. [Winter demo dataset](packs/winter_demo/README.md)

## What is in the pack?

[PackService](../server/src/common/pack.service.ts) loads the five JSON files under `packs/winter/` together. They describe one store, so products and policies inherit their store from the pack directory. The two examples and the scoring key have separate uses.

| File | One record represents | Starter size | Used by |
| --- | --- | ---: | --- |
| [store.json](packs/winter/store.json) | The merchant operating the shop | 1 object | Store and dashboard |
| [products.json](packs/winter/products.json) | A sellable product or priced bundle | 4 products | Store, agent and shopper simulator |
| [policies.json](packs/winter/policies.json) | A merchant-approved policy | 3 policies | Store and agent, for pickup, delivery and bundle colour questions |
| [rules.json](packs/winter/rules.json) | The store's pricing, approval and experiment settings | 1 object | Proposal validation and A/B decisions |
| [messages.json](packs/winter/messages.json) | One buyer turn in an enquiry | 10 messages in 9 enquiries from 9 customers | Agent tagging and trigger counting |
| [enquiry.json](examples/winter/enquiry.json) | One complete buyer–seller conversation | 1 example with 4 turns | Conversation UI and join example |
| [shop-events.json](examples/winter/shop-events.json) | One shopper action at a point in time | 14 events in 3 sessions | Tracking and analytics examples |
| [message-labels.json](_truth/winter/message-labels.json) | The expected product and topic for one buyer message | 10 labels | Offline scoring only. Keep this file out of the app loader and agent prompts. |

## Issue mix

The tagger contract defines **five issue topics plus `none`**. The starter contains examples of three issue topics and one ordinary message. Each buyer message has one expected label in this pack. The message percentages use all 10 buyer messages. The customer percentages use all 9 distinct customers. Each customer raises a single topic in this starter. [Topic definitions](../server/src/contracts/enquiry.ts)

| Topic | What it means | Messages / 10 | Customers / 9 | Example in this pack |
| --- | --- | ---: | ---: | --- |
| `product_description_misleading` | The description leaves a material product question unanswered or gives a misleading impression | 7 (70%) | 6 (66.7%) | Buyers ask about the crew top's warmth and how to layer it. |
| `product_name_misleading` | The product name gives the buyer the wrong impression about the item or its contents | 0 (0%) | 0 (0%) | No example in this iteration. |
| `bundle_swap` | The buyer wants to change part of an existing bundle | 1 (10%) | 1 (11.1%) | `message_04` asks for navy on the second Thermal Duo top. |
| `bundle_offer` | The buyer wants a new combination or a price for buying items together | 0 (0%) | 0 (0%) | No example in this iteration. |
| `policy_misleading` | The buyer needs clarification about a store policy | 1 (10%) | 1 (11.1%) | `message_06` asks when the delivery clock starts. |
| `none` | An ordinary message with no issue to act on | 1 (10%) | 1 (11.1%) | `message_09` thanks the store for the socks. |
| **Total** | | **10 (100%)** | **9 (100%)** | |

**Missing-item requests** account for **0 of 10 messages (0%)**. The wider dataset brief includes shoppers asking for an item the store does not sell. The current tagger contract has no dedicated missing-item label. The crew top questions concern a listed product with a missing *detail* and count under `product_description_misleading`.

**Why seven warmth messages produce six customers.** `message_01` and `message_02` come from `buyer_01` in the same enquiry. At the default threshold of five distinct customers per product and topic, `message_08` reaches the threshold and `message_10` supplies the sixth customer. The pack deliberately concentrates warmth questions to exercise that trigger. These proportions describe the deliberately constructed sample.

## Field dictionary

IDs are strings. Timestamps are ISO 8601 strings in UTC. Prices and event values are numbers in MYR. A nullable field can hold JSON `null`. An optional field can be absent.

| Record | Fields and meaning |
| --- | --- |
| Store | `id` is the store key, `name` the trading name, `city` the location and `currency` the currency code (`MYR`). |
| Product | `id` is the join key. `name`, `category` and `description` are storefront text. `price` is the listed price. `facts` maps merchant fact names to text, including the catalog code in `facts.sku`. `options` and `faq` are arrays. Bundles also have a `bundle` object. |
| Product option | Each group has `id`, display `label`, a boolean `required` flag and a `values` array. Each value has `id`, `label` and an RM `surcharge`. |
| FAQ and bundle component | Each FAQ entry has `id`, question `q` and answer `a`. Each `bundle.items[]` entry has `productId` pointing to a product's `id` and an integer `quantity`. |
| Policy | `id` is the policy key, `title` names the subject and `text` gives the approved wording. |
| Rules | `priceFloor` maps product IDs to minimum prices in RM. `maxBundleDiscountPct` caps the percentage discount against component prices. `bannedClaims` lists prohibited wording. `needsApproval` is an empty array. Every supported patch type uses automated validation. `decision.alpha` is the significance threshold and `decision.buyersPerArm` is the target per arm. Optional `merchantNotes` holds additional constraints. |
| Buyer message | `id` identifies a turn, `enquiryId` groups turns, and `customerId` identifies the buyer for counting. `productId` links to a product or is null for a store-wide question. `text` is the buyer's wording and `at` is its timestamp. The contract also permits optional, nullable `experimentId` and `arm` (A or B). The starter messages omit both. |
| Enquiry example | `id` matches the buyer messages' `enquiryId`. `customerId`, `sessionId` and `productId` link the conversation to a buyer, visit and product. Each `turns[]` entry has `role` (buyer or seller), `text` and `at`. The buyer turns also carry `messageId` and `eventId`. |
| Shop event | `id` identifies an event and `sessionId` groups a visit. `type` is the action, `at` is when it happened and nullable `productId` identifies the item. `value` is the amount paid on a buy and zero otherwise. Optional `text` carries an ask and optional `reason` explains a departure. Nullable `experimentId` and `arm` associate an event with an experiment. |
| Expected label | `messageId` joins to a buyer message's `id`, `topic` is the expected tag and nullable `productId` is the expected product association. |

The four entries illustrate different product shapes.

| SKU | Product ID | Listed price | Detail to look for |
| --- | --- | ---: | --- |
| W01 | `thermal_top` | RM39 | Size options and a merchant warmth fact absent from the public description |
| W02 | `thermal_turtleneck` | RM55 | Separate size and colour option groups |
| W06 | `ankle_socks` | RM15 | A populated FAQ and an empty options array |
| B01 | `thermal_duo` | RM89 | Two W02 turtlenecks, expressed as one component row with quantity 2 |

## Assumptions and interpretation

- **Merchant policy is authoritative.** Assume the three supplied policies are correct for this store and stay fixed throughout the replay. Buyers can still misunderstand them. For `message_06`, the approved delivery text already says the window starts after dispatch. A clarification should surface that answer and preserve the delivery commitment.
- **Catalog facts support edits.** Warmth guidance comes from `facts.warmth`. The Thermal Duo packing policy permits navy for the second top at zero surcharge. The bundle page initially offers only a size selector. This gives the agent a concrete reason to propose a colour option.
- **Inventory is unlimited for listed products.** Catalog membership determines what the shop sells. The dataset records purchases as `buy` events. Orders, refunds and stock movements are outside this starter's scope.
- **Rules limit proposals.** The maximum bundle discount is 20%. New bundles enter A/B testing automatically when their components and prices pass the store rules. The experiment settings use `alpha = 0.05` and 100 finished shoppers per arm. The 3 example sessions all have null experiment and arm IDs and provide baseline arithmetic only.
- **Conversation and traffic samples overlap.** Only `enquiry_01` has a full illustrated transcript and matching traffic. Its two buyer turns appear in both the seed messages and the ask events. Use one ingestion path for those turns to avoid double counting. The remaining eight enquiries have buyer messages only.

## Replay and expected results

Trace the first question through `message_01`, `enquiry_01` and `event_03`. All three identify the same buyer turn about `thermal_top`. In the same session, a follow-up ask precedes an RM39 purchase. Across the three example sessions there are 3 views, 3 clicks, 2 asks, 3 cart additions, 2 purchases and 1 departure. Expected revenue is **RM54**. One of three sessions asked a question and two of three bought. Use the three sessions as the denominator for these event metrics.

`PackService.load()` reads the winter pack directly. The scaffold's default store provider serves contract fixtures. With the pack-backed store and agent logic enabled, post the buyer messages from the repository root.

```sh
curl --fail-with-body -H 'Content-Type: application/json' \
  --data-binary @data/packs/winter/messages.json \
  http://localhost:3000/api/agent/messages
```

For a tracking replay, post the event array to `POST /api/tracking/events` and omit each fixture's `id` so tracking assigns a fresh event ID. The example transcript uses the static fixture IDs.
