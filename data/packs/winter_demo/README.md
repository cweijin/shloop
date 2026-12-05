# Winter demo dataset

Kabus Travel Wear is a synthetic winter-wear shop in Puchong, Malaysia. This pack gives the improvement loop four recurring requests to discover. Store staff have the answers in the catalog and policies. Buyers still ask because the public page leaves something unclear or an allowed choice is missing. Set `SHLOOP_PACK=winter_demo` to select this pack through `PackService.load()`.

The seed covers every day of **1–30 November 2026** in Malaysia. Timestamps are stored in UTC. The early visits establish ordinary shopping activity before the four recurring issues reach their thresholds. On 5 and 15 November, the shop has visits but receives no enquiries.

| November dates (MYT) | Visits | Conversations | Buyer messages | Purchases | Revenue |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1–15 | 480 | 40 | 44 | 51 | RM4,111 |
| 16–29 | 480 | 60 | 77 | 56 | RM4,152 |
| 30 | 32 | 11 | 12 | 1 | RM49 |
| **Full month** | **992** | **111** | **133** | **108** | **RM8,312** |

## Four questions to follow

| Page | What buyers see | Merchant evidence for a change | Distinct customers | Fifth customer reached at |
| --- | --- | --- | ---: | --- |
| W01 Thermal Crew Top, RM39 | The page mentions seams and packing. Buyers ask whether the top works alone in the cold. | `thermal_top.facts.warmth` identifies a Light base layer and describes when to add a mid layer and jacket. | 11 | `message_057_01` |
| B04 Head-to-Toe Winter Set, RM199 | The name suggests a whole outfit. Buyers ask if the bag includes a jacket. | The six components and `head_to_toe.facts.contents` identify what's included and say the jacket is sold separately. | 11 | `message_020_01` |
| B01 Thermal Duo, RM89 | The page shows two charcoal turtlenecks and a size selector. Buyers want one top in navy. | The `bundle_colours` policy permits navy for the second top at the same price. The loop can test that selector automatically once it passes the seller-rule checks. | 13 | `message_026_01` |
| W05 Thermal Long Johns, RM49 | Buyers want one pair of long johns with two pairs of W07 crew socks in one set. | Each pair of socks is RM17. The basket costs RM83 separately. The 20% bundle discount cap permits a set price from RM66.40. | 7 | `message_066_01` |

Replay messages in timestamp order. The trigger counts distinct customers per product and topic. The five pickup messages in `enquiry_021` come from one customer and all carry `none`. On 30 November, nine W05 bundle requests arrive in eight conversations from seven people. The returning `buyer_063` appears in two visits before the fifth buyer arrives. The two older bundle requests concern different products.

## Data dictionary

The runtime loader reads the five JSON files in this directory together. Other files support replay or offline evaluation.

| File | Size and unit | Fields and joins |
| --- | --- | --- |
| [store.json](store.json) | 1 shop | `id`, `name`, `city`, `currency`. Products and policies belong to this shop through the pack. |
| [products.json](products.json) | 14 individual products and 4 priced bundles | `id` is the join key. `facts.sku` carries W01–W14 or B01–B04. `name`, `category`, `description`, numeric RM `price`, and merchant `facts` describe the item. Each `options[]` group has `id`, `label`, `required` and `values[]` with `id`, `label` and RM `surcharge`. Each `faq[]` entry has `id`, `q`, `a`. Each `bundle.items[]` entry has a component `productId` and integer `quantity`. |
| [policies.json](policies.json) | 5 policies | `id`, `title`, `text` cover pickup, delivery windows, same-day delivery, bundle colours and set pricing. |
| [rules.json](rules.json) | 1 store ruleset | `priceFloor` maps product IDs to RM. `maxBundleDiscountPct`, `bannedClaims` and `merchantNotes` constrain proposals. `needsApproval` is an empty array. `decision` contains `alpha` and `buyersPerArm`. |
| [messages.json](messages.json) | 133 buyer turns from 110 customers | `id`, `enquiryId`, `customerId`, nullable `productId`, `text`, UTC timestamp `at`. Messages arrive in chronological order and carry no expected labels. |
| [enquiries.json](../../replay/winter_demo/enquiries.json) | 111 conversations, 266 buyer and seller turns | `id`, `customerId`, `sessionId`, nullable `productId`, `turns[]`. Each turn has `role`, `text`, `at`. Buyer turns also have `messageId` and `eventId` for exact joins. |
| [events.jsonl](../../replay/winter_demo/events.jsonl) | 2,992 shopper actions in 992 sessions | One JSON record per line. `id`, `sessionId`, `type`, nullable `productId`, RM `value`, `at`, `experimentId`, `arm`. Asks have `text` and departures have `reason`. The experiment fields are null throughout the historical baseline. |
| [message-labels.json](../../_truth/winter_demo/message-labels.json) | 133 offline expected tags | `messageId` joins to a buyer turn. `topic` uses the current dataset vocabulary, `productId` is nullable, and `case` distinguishes the authored scenario, including missing-item requests. |
| [dialogues.tsv](../../_truth/winter_demo/dialogues.tsv) | 77 exchanges from 16–29 November | `thread`, `sku`, `case`, `buyer`, `seller`. One row pairs a buyer's message with the staff reply. A dash in `sku` represents a store-wide enquiry. |
| [early-november.tsv](../../_truth/winter_demo/early-november.tsv) | 44 exchanges from 1–15 November | Uses the same five columns as `dialogues.tsv`. Includes routine shopping, delivery and pickup clarifications, and missing-item enquiries. |
| [bundle-demand.tsv](../../_truth/winter_demo/bundle-demand.tsv) | 12 exchanges from 30 November | Same five fields plus `customer`, an optional existing buyer ID. A new visit can open an enquiry for the same buyer. |

Post `messages.json` to replay buyer demand with stable customer IDs. The event stream identifies visits by `sessionId`; join through the enquiries to recover returning buyers. Posting both messages and their ask events can duplicate the signal. Tracking assigns event IDs on ingestion. The transcripts link to the static replay IDs. Only expose the five runtime files to the application. The labelled sources, held-out goals and illustrative patch under `data/_truth/` are for offline evaluation.

## Issue mix

The denominators are **133 buyer messages** and **110 distinct customers**. One customer raises two topics, so customer counts overlap. The mix deliberately concentrates four recurring issues and includes ordinary traffic for comparison.

| Expected topic | Buyer messages | Customers | What it covers |
| --- | ---: | ---: | --- |
| `product_description_misleading` | 16 (12.0%) | 11 (10.0%) | Warmth and layering information omitted from the crew top description |
| `product_name_misleading` | 13 (9.8%) | 11 (10.0%) | Expectations about a jacket in the Head-to-Toe set |
| `option_add` | 17 (12.8%) | 13 (11.8%) | Requests for a different colour within the Thermal Duo |
| `bundle_offer` | 11 (8.3%) | 9 (8.2%) | Nine turns about W05 with W07 and two other accessory offers |
| `none` | 76 (57.1%) | 67 (60.9%) | 52 routine shopping turns, 15 policy questions and 9 missing-item requests |

**Missing items** account for 9/133 messages (6.8%) from 9/110 customers (8.2%). Buyers ask for earmuffs, backpack covers, insoles, ponchos, scarves, children's snow boots, ski goggles, ski bibs and a balaclava. They have `productId: null` and the offline case `missing`. The current tag contract uses `none` for these requests. The business goal is to record unmet demand without triggering a page change. [Business logic](../../../docs/BUSINESS_LOGIC.md)

For offline scoring use [the current per-message key](../../_truth/winter_demo/message-labels.json). The earlier `labels.json` is frozen for the agent regression that still uses the previous vocabulary. The agent migration tracks retiring that snapshot. [Agent issue #71](https://github.com/cweijin/shloop/issues/71)

## Baseline and assumptions

- The historical storefront stays fixed from 1 to 30 November 2026. Prices are in MYR. Treat the supplied merchant policies and catalog facts as authoritative. A shopper can still misunderstand a policy or miss a fact.
- Listed items have unlimited inventory. A purchase is a single-unit `buy` event at its catalog price. The dataset excludes orders and refunds. Rule settings cap bundle discounts at 20%. Every valid proposal proceeds directly to an A/B test, including a new bundle SKU, a new option or a page edit. A rule violation blocks the proposal.
- The month includes all 111 authored conversations and 881 visits without an enquiry. Quiet sessions select among the 18 catalog entries. The generator samples clicks, carts and purchases for historical traffic independently of any proposed edit.
- Of 992 sessions, **111 asked (11.2%)** and **108 bought (10.9%)**, for **RM8,312**. The 2,992 events comprise 992 views, 646 clicks, 133 asks, 229 cart additions, 108 buys and 884 departures. Each session ends once. These are deliberately seeded demo rates.
- The pack is compatible with the app loader. The store loads its baseline from the selected pack. No agent or experiment decision is precomputed in the runtime data.

## Rebuild, check and replay

Run from the repository root with Python 3.9 or later. The storefront and authored dialogues are the inputs. Seed 42 reproduces all four generated files byte for byte.

```sh
python3 -B data/tools/build_winter_demo.py --seed 42
python3 -B data/tools/check_winter_demo.py
python3 -B data/tools/replay_winter_bundle.py
python3 -B data/tools/replay_winter_offer.py
```

After installing the project dependencies with `npm ci`, run the loader and TypeScript contract check with `npx --no-install tsx --tsconfig server/tsconfig.json data/tools/check_winter_contracts.mts`.

The Python checker rebuilds to a temporary directory, compares the outputs, and checks timestamps, references, funnel exits, sale values and the distinct-customer thresholds. To explore another seed, use `--output-root /tmp/winter-demo-trial` with the build command. This writes the generated observations under the supplied directory.

With the agent logic enabled, start the service with `SHLOOP_PACK=winter_demo npm run dev:server`. Then send the chronological buyer messages through the agent endpoint.

```sh
curl --fail-with-body -H 'Content-Type: application/json' \
  --data-binary @data/packs/winter_demo/messages.json \
  http://localhost:3000/api/agent/messages
```

## Held-out shopping tasks

The [held-out file](../../_truth/winter_demo/heldout.json) contains six colour-and-budget tasks for B01 and four editorial tasks for W01 and B04. For the editorial tasks, review the buyer-visible page against the stated goal and rubric. Keep merchant-only facts out of the buyer's view.

The bundle replay applies the [illustrative second-top selector](../../_truth/winter_demo/bundle-option.json) offline. A scripted shopper asks and leaves if the desired pair cannot be selected. A shopper who finds the pair buys only if the displayed price fits their budget. Both arms use the same six desires and budgets, including a shopper who wants two navy tops and one whose budget is below RM89.

| Six matched tasks | Asked | Bought |
| --- | ---: | ---: |
| Current two-charcoal configuration | 4 | 1 |
| Candidate with a second-top colour selector | 1 | 4 |

The replay prints per-task outcomes so a reviewer can trace every count. Pass `--patches` a file containing `[]` to run the unchanged comparison. These counts illustrate the scripted choice rule. They are too small for an A/B decision or a claim about real shoppers.

### New bundle and budget boundaries

Six buyers specify a basket and a maximum spend. The replay finds the cheapest exact basket using singles and the optional W05/W07 set. Each task has an `id`, a buyer `goal`, an `items` map of product IDs to quantities and a `budgetMyr`. The example `add_bundle` patch adds one pair of long johns and two pairs of crew socks for RM66.40. The current catalog sells the same basket for RM83. [Buyer tasks](../../_truth/winter_demo/offer-tasks.json) · [Example patch](../../_truth/winter_demo/new-bundle.json)

| Exact shopping goal | Budget | Singles | With the set |
| --- | ---: | --- | --- |
| One pair of long johns and two pairs of crew socks | RM83.00 | Buy, RM83.00 | Buy, RM66.40 |
| Same basket at the set price | RM66.40 | Leave | Buy, RM66.40 |
| Same basket, one sen below the set price | RM66.39 | Leave | Leave |
| Two pairs of crew socks only | RM34.00 | Buy, RM34.00 | Buy, RM34.00 |
| One pair of long johns only | RM49.00 | Buy, RM49.00 | Buy, RM49.00 |
| One pair of long johns and three pairs of crew socks | RM84.00 | Leave | Buy, RM83.40 |

Three of six budgets cover their baskets at the original prices. Five cover them with the candidate set. These tasks check pricing and quantities. The simulator runs its own shopper cohort to produce an A/B verdict. With the simulator scripts installed, run `npm run ab:bundle -- --twins --seed 1`. This isolated scenario supplies the W05/W07 proposal itself. To exercise discovery from buyer messages, use the agent endpoint above.
