# Winter starter dataset

Kabus Travel Wear is a synthetic winter-wear shop in Puchong, Malaysia. This pack gives the team one question to follow from a buyer's message to a possible store edit. The Thermal Crew Top page describes the seams and packaging. Six buyers ask how warm it is. The merchant's catalog says it is a light base layer and explains when to add a mid layer and jacket. A proposed description edit can draw on that fact, and a later experiment can measure whether fewer buyers need to ask.

For the hackathon demo, select `SHLOOP_PACK=winter_demo`. Its 133 buyer messages cover four recurring store requests across 992 visits from 1–30 November 2026. The pack guide includes the schema, issue proportions, trigger examples and replay commands. [Winter demo dataset](packs/winter_demo/README.md)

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
