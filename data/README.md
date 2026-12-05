# Kabus Travel Wear datasets

Use `winter_train` to develop the store improvement loop and `winter_test` to evaluate the frozen version. Both contain synthetic English and Malay buyer conversations for the same winter-wear shop in Puchong, Malaysia. September and October 2026 are training months. November 2026 is a fresh held-out month. The manifest gives the inclusive local dates and file paths relative to `data/`. [Split manifest](splits/winter_2026.json)

## Three-month split

| Period in Malaysia | Pack | Conversations | Distinct buyers | Buyer messages | Shopping visits | Events |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| 1–30 September | `winter_train` | 265 | 232 | 331 | 2,701 | 8,101 |
| 1–31 October | `winter_train` | 320 | 305 | 407 | 3,047 | 9,220 |
| 1–30 November | `winter_test` | 368 | 318 | 472 | 3,468 | 10,480 |
| **Total** | | **953** | **834** | **1,210** | **9,216** | **27,801** |

The training split contains **585 conversations from 516 buyers**. Twenty-one buyers appear in both training months, so their monthly buyer counts overlap. The November holdout has **368 conversations from 318 different buyers**. Across the three months, 107 buyers open more than one conversation. A customer can open up to four in this seed.

### How traffic and conversations vary

Each local day gets a fresh traffic draw. The generator models a busier lead-up to winter travel, weekends, late-month shopping and a short campaign around 9 September, 10 October and 11 November. Arrivals cluster around lunch and in the evening. A visit can lead to a conversation, and campaign-day shoppers are more likely to ask for a bundle. These are assumptions for a fictional shop. The rates have not been calibrated against a merchant's logs.

| Measured in seed 42 | September | October | November |
| --- | ---: | ---: | ---: |
| Fewest–most conversations on a day | 3–19 | 3–21 | 3–25 |
| Threads with one buyer turn | 209 | 247 | 283 |
| Threads with two buyer turns | 46 | 59 | 66 |
| Threads with three buyer turns | 10 | 14 | 19 |

Chats range from short English or Malay questions to mixed-language orders, clarifications and acknowledgements. For example, a training buyer asks “The Layer Duo size button changes both shirts. Can I choose the pieces separately?” The seller confirms that each top can have its own size at the listed price. The buyer closes with “that clears it up for me, thanks!” The first buyer turn is labelled `option_add` and the closing turn is labelled `none`. Across training, the median seller reply takes about 130 seconds and the 90th percentile takes about seven minutes.

### What the loop can learn

The schema has **four issue topics plus `none`**. Use `option_add` when a buyer wants a selectable choice on an existing listing, such as a second colour in a set. Use `bundle_offer` when the buyer wants a new combination sold together. This table counts each conversation once by its opening question. The training percentages use all 585 conversations. Test percentages use all 368. Labels record the topic of each individual turn, so a thank-you after a product question counts as `none` when scoring messages. The shared `CURRENT_TOPICS` list defines the allowed labels. Use those labels for exact-match scoring. The live agent, hosted decision schema and dashboard have separate migration issues. [Topic schema](../server/src/contracts/enquiry.ts)

| Expected topic | Buyer situation | Sep | Oct | Train share | Nov test (share) |
| --- | --- | ---: | ---: | ---: | ---: |
| `product_description_misleading` | Five descriptions omit a merchant fact | 21 | 42 | 10.8% | 47 (12.8%) |
| `product_name_misleading` | The Head-to-Toe name suggests a jacket might be included | 19 | 27 | 7.9% | 41 (11.1%) |
| `option_add` | Buyers want a selectable colour or component size on an existing set | 20 | 26 | 7.9% | 31 (8.4%) |
| `bundle_offer` | Buyers request one of two new product combinations | 16 | 20 | 6.2% | 27 (7.3%) |
| `none` · policy question | The existing delivery policy answers the buyer | 22 | 26 | 8.2% | 31 (8.4%) |
| `none` · missing item | The buyer asks for an unlisted item, such as snow boots | 19 | 23 | 7.2% | 18 (4.9%) |
| `none` · routine | Product fit, care, packaging, prices and other catalog questions | 148 | 156 | 52.0% | 173 (47.0%) |
| **Total** | | **265** | **320** | **100%** | **368 (100%)** |

### Ten expected store changes

Score issue discovery by the pair `(productId, topic)`. Each split has the same **10 target pairs across 10 listings**. The table counts conversations by their opening question. In seed 42, the buyers within each row are distinct in each split, so these are also the per-target buyer counts. The bundle rows identify the listing where buyers asked and the two catalog components needed for the new offer.

| Topic | Listing | Expected change | Sep–Oct train | Nov test |
| --- | --- | --- | ---: | ---: |
| Description | W01 · `thermal_top` | Explain when the light crew top needs a mid layer and outer jacket. | 18 | 12 |
| Description | W09 · `knit_beanie` | State that the hat comes in one adult stretch size. | 14 | 10 |
| Description | W10 · `touchscreen_gloves` | Identify the thumb and index finger as the two touchscreen tips. | 14 | 10 |
| Description | W11 · `neck_warmer` | Identify the material as polyester fleece. | 8 | 7 |
| Description | W13 · `fleece_jacket` | Give the cold-water machine-wash instructions. | 9 | 8 |
| Selectable option | B01 · `thermal_duo` | Let the buyer choose navy or charcoal for the second top. | 28 | 18 |
| Selectable option | B03 · `layer_duo` | Let the buyer select the crew and turtleneck sizes independently. | 18 | 13 |
| New bundle | W05 · `thermal_long_johns` | Offer one pair of long johns with two pairs of W07 crew socks. | 21 | 17 |
| New bundle | W12 · `hand_warmers` | Offer one box of hand warmers with one W09 knit beanie. | 15 | 10 |
| Name | B04 · `head_to_toe` | Clarify in the set name that the jacket is sold separately. | 46 | 41 |
| **Total actionable conversations** | | | **191** | **146** |

Each target crosses the threshold of five distinct buyers in each split. The other 394 training conversations and 222 test conversations open with `none`, including 48 training and 31 test conversations about an existing delivery policy. For store-level evaluation, count each correctly identified target once and report the result out of ten. Measure the effect of a proposed change in its A/B test.

### Files and joins

The two packs have the same schema. Run the agent on the buyer messages. The transcripts and event stream let teammates reconstruct the shopping session. Offline labels provide the answer key for scoring.

| Table | Rows, columns and joins | Training | Test |
| --- | --- | --- | --- |
| Store | One merchant. `id`, `name`, `city`, `currency` | [Store](packs/winter_train/store.json) | [Store](packs/winter_test/store.json) |
| Products | 18 catalog entries including 4 bundles. `id`, `name`, `category`, `description`, `price`, `facts`, `options`, `faq` and optional `bundle.items`. Each component links to a product and quantity. | [Products](packs/winter_train/products.json) | [Products](packs/winter_test/products.json) |
| Policies | 5 merchant-approved policies. `id`, `title`, `text` | [Policies](packs/winter_train/policies.json) | [Policies](packs/winter_test/policies.json) |
| Rules | One configuration. `priceFloor`, `maxBundleDiscountPct`, `bannedClaims`, `needsApproval`, `decision`, `merchantNotes` | [Rules](packs/winter_train/rules.json) | [Rules](packs/winter_test/rules.json) |
| Messages | One row per buyer turn. `id`, `enquiryId`, `customerId`, `productId`, `text` and `at`, sorted by time. | [738 messages](packs/winter_train/messages.json) | [472 messages](packs/winter_test/messages.json) |
| Enquiries | One conversation. `id`, `customerId`, `sessionId`, `productId`, `turns[]`. Each turn has `role`, `text`, `at`. Buyer turns also have `messageId` and `eventId`. | [585 enquiries](replay/winter_train/enquiries.json) | [368 enquiries](replay/winter_test/enquiries.json) |
| Events | One JSON object per line. `id`, `sessionId`, `experimentId`, `arm`, `type`, `productId`, `value`, `at`, with `text` for asks or `reason` for departures. | [17,321 events](replay/winter_train/events.jsonl) | [10,480 events](replay/winter_test/events.jsonl) |
| Labels | One expected tag per buyer turn. `messageId` joins to the public message, `topic` and `productId` give the expected prediction, and `case` identifies the specific product request or the kind of neutral turn. | [738 training labels](_truth/winter_train/labels.json) | [472 test labels for offline scoring](_truth/winter_test/labels.json) |

A buyer turn, its message and its `ask` event all carry the same text and timestamp. Pick one ingestion path to count the interaction once. For a customer-level trigger, count distinct `customerId` values per product and topic.

### Assumptions and use of the holdout

- The catalog, merchant facts and five policies stay fixed across all three months. Treat the policies as correct. Buyers can ask about delivery from different product pages. Multiple questions from the same buyer count once per product and topic.
- Catalog membership defines availability. A historical purchase records one catalog item at its listed MYR price. At listed prices, the long johns and two pairs of crew socks total RM83.00. A knit beanie and one box of hand warmers total RM51.00. The rules cap discounts at 20% and allow all validated patch types, including new bundles, to enter testing automatically.
- Both split catalogs include a merchant sizing fact for the Layer Duo. Staff can pack its two tops independently in sizes S–XL at the listed set price. The initial page has one size selector for the whole set.
- Topic weights describe likely demand. A shuffled pool distributes each topic’s conversations among its target listings. Each visit draws its own outcome. Training and test use separate banks of buyer wording. Short questions can repeat within a split. Seed 42 produces 424 distinct openings across the 585 training conversations and 295 across the 368 test conversations. Seller replies use the merchant catalog and policies.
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

Use training labels for development. Freeze the agent and its thresholds before replaying November. Save the predictions from `GET /api/agent/tags` and then join to the November labels by `messageId` offline. For exact turn accuracy, count a turn as correct when its predicted set of `(topic, productId)` pairs equals the single expected pair. Count missing predictions as misses and use all 472 buyer turns as the denominator. Keep the contents of `_truth/` outside the app and model prompts.

The checked-in build uses seed 42. From the repository root, regenerate the observations and verify joins, dates, issue mix, split isolation and byte-for-byte reproducibility.

```sh
python3 data/tools/build_winter_split.py
python3 data/tools/check_winter_split.py
npx tsx --tsconfig server/tsconfig.json data/tools/check_winter_contracts.mts winter_train
npx tsx --tsconfig server/tsconfig.json data/tools/check_winter_contracts.mts winter_test
```

## Starter dataset and single-month demo

Kabus Travel Wear is a synthetic winter-wear shop in Puchong, Malaysia. This pack gives the team one question to follow from a buyer's message to a possible store edit. The Thermal Crew Top page describes the seams and packaging. Six buyers ask how warm it is. The merchant's catalog says it is a light base layer and explains when to add a mid layer and jacket. A proposed description edit can draw on that fact, and a later experiment can measure whether fewer buyers need to ask.

For the hackathon demo, select `SHLOOP_PACK=winter_demo` and score with [the current demo labels](_truth/winter_demo/message-labels.json). Its 133 buyer messages cover four recurring store requests across 992 visits from 1–30 November 2026. The pack guide includes the schema, issue proportions, trigger examples and replay commands. [Winter demo dataset](packs/winter_demo/README.md)

For a larger replay, select `SHLOOP_PACK=winter_expanded`. It includes all 111 demo conversations plus 222 additional conversations across the same month. [Expanded November dataset](packs/winter_expanded/README.md)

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

The tagger contract defines **four issue topics plus `none`**. The starter contains two issue topics and two messages labelled `none`. Each buyer message has one expected label in this pack. The message percentages use all 10 buyer messages. The customer percentages use all 9 distinct customers. Each customer raises a single topic in this starter. [Topic definitions](../server/src/contracts/enquiry.ts)

| Topic | What it means | Messages / 10 | Customers / 9 | Example in this pack |
| --- | --- | ---: | ---: | --- |
| `product_description_misleading` | The description leaves a material product question unanswered or gives a misleading impression | 7 (70%) | 6 (66.7%) | Buyers ask about the crew top's warmth and how to layer it. |
| `product_name_misleading` | The product name gives the buyer the wrong impression about the item or its contents | 0 (0%) | 0 (0%) | No example in this iteration. |
| `option_add` | The buyer wants a selectable option on an existing listing | 1 (10%) | 1 (11.1%) | `message_04` asks for navy on the second Thermal Duo top. |
| `bundle_offer` | The buyer wants a new combination or a price for buying items together | 0 (0%) | 0 (0%) | No example in this iteration. |
| `none` | An ordinary enquiry or acknowledgement | 2 (20%) | 2 (22.2%) | `message_06` asks about the delivery window and `message_09` thanks the store for the socks. |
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

- **Merchant policy is authoritative.** Assume the three supplied policies are correct for this store and stay fixed throughout the replay. Buyers can still misunderstand them. For `message_06`, the approved delivery text already says the window starts after dispatch. The buyer can be answered from that policy, so the expected topic is `none`.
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
