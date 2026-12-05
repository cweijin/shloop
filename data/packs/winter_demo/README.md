# Winter demo dataset

Kabus Travel Wear is a synthetic winter-wear shop in Puchong, Malaysia. This pack gives the improvement loop three page problems to discover. Store staff have the answers in the catalog and policies. Buyers still ask because the public page leaves something unclear or an allowed choice is missing. Set `SHLOOP_PACK=winter_demo` to select this pack through `PackService.load()`.

## Three questions to follow

| Page | What buyers see | Merchant evidence for a change | Distinct customers | Fifth customer reached at |
| --- | --- | --- | ---: | --- |
| W01 Thermal Crew Top, RM39 | The page mentions seams and packing. Buyers ask whether the top works alone in the cold. | `thermal_top.facts.warmth` identifies a Light base layer and describes when to add a mid layer and jacket. | 11 | `message_057_01` |
| B04 Head-to-Toe Winter Set, RM199 | The name suggests a whole outfit. Buyers ask if the bag includes a jacket. | The six components and `head_to_toe.facts.contents` identify what's included and say the jacket is sold separately. | 11 | `message_020_01` |
| B01 Thermal Duo, RM89 | The page shows two charcoal turtlenecks and a size selector. Buyers want one top in navy. | The `bundle_colours` policy permits navy for the second top at the same price. The loop can test that selector automatically once it passes the seller-rule checks. | 12 | `message_026_01` |

Replay messages in timestamp order. The trigger counts distinct customers per product and topic. The five pickup messages in `enquiry_021` come from one customer and contribute one vote.

## Data dictionary

The runtime loader reads the five JSON files in this directory together. Other files support replay or offline evaluation.

| File | Size and unit | Fields and joins |
| --- | --- | --- |
| [store.json](store.json) | 1 shop | `id`, `name`, `city`, `currency`. Products and policies belong to this shop through the pack. |
| [products.json](products.json) | 14 individual products and 4 priced bundles | `id` is the join key. `facts.sku` carries W01–W14 or B01–B04. `name`, `category`, `description`, numeric RM `price`, and merchant `facts` describe the item. Each `options[]` group has `id`, `label`, `required` and `values[]` with `id`, `label` and RM `surcharge`. Each `faq[]` entry has `id`, `q`, `a`. Each `bundle.items[]` entry has a component `productId` and integer `quantity`. |
| [policies.json](policies.json) | 5 policies | `id`, `title`, `text` cover pickup, delivery windows, same-day delivery, bundle colours and set pricing. |
| [rules.json](rules.json) | 1 store ruleset | `priceFloor` maps product IDs to RM. `maxBundleDiscountPct`, `bannedClaims` and `merchantNotes` constrain proposals. `needsApproval` is an empty array. `decision` contains `alpha` and `buyersPerArm`. |
| [messages.json](messages.json) | 77 buyer turns from 60 customers | `id`, `enquiryId`, `customerId`, nullable `productId`, `text`, UTC timestamp `at`. Messages arrive in chronological order and carry no expected labels. |
| [enquiries.json](../../replay/winter_demo/enquiries.json) | 60 full conversations, 154 buyer and seller turns | `id`, `customerId`, `sessionId`, nullable `productId`, `turns[]`. Each turn has `role`, `text`, `at`. Buyer turns also have `messageId` and `eventId` for exact joins. |
| [events.jsonl](../../replay/winter_demo/events.jsonl) | 1,468 shopper actions in 480 sessions | One JSON record per line. `id`, `sessionId`, `type`, nullable `productId`, RM `value`, `at`, `experimentId`, `arm`. Asks have `text` and departures have `reason`. The experiment fields are null throughout the historical baseline. |
| [labels.json](../../_truth/winter_demo/labels.json) | 77 offline expected tags | `messageId` joins to a buyer turn. `topic` uses the app enum, `productId` is nullable, and `case` distinguishes the authored scenario, including missing-item requests. |
| [dialogues.tsv](../../_truth/winter_demo/dialogues.tsv) | 77 authored exchanges | `thread`, `sku`, `case`, `buyer`, `seller`. One row pairs a buyer's message with the staff reply. A dash in `sku` represents a store-wide enquiry. |

Use either the buyer messages or their matching ask events to feed the same enquiries into the agent. Posting both paths can duplicate the signal. Tracking assigns its own event ID on ingestion. The transcripts link to the static IDs in the replay file. Only expose the five runtime files to the application. The labelled sources, held-out goals and illustrative patch under `data/_truth/` are for offline evaluation.

## Issue mix

The denominators are **77 buyer messages** and **60 distinct customers**. One customer raises two topics, so customer counts overlap. The mix deliberately concentrates three recurring issues and includes ordinary traffic for comparison.

| App topic | Buyer messages | Customers | What it covers |
| --- | ---: | ---: | --- |
| `product_description_misleading` | 16 (20.8%) | 11 (18.3%) | Warmth and layering information omitted from the crew top description |
| `product_name_misleading` | 13 (16.9%) | 11 (18.3%) | Expectations about a jacket in the Head-to-Toe set |
| `bundle_swap` | 16 (20.8%) | 12 (20.0%) | Requests for a different colour within the Thermal Duo |
| `bundle_offer` | 2 (2.6%) | 2 (3.3%) | Requests for new combinations or a set price |
| `policy_misleading` | 10 (13.0%) | 5 (8.3%) | Delivery or pickup clarification, split across store-wide and product-linked questions |
| `none` | 20 (26.0%) | 20 (33.3%) | 17 routine turns and 3 missing-item requests |

**Missing items** account for 3/77 messages (3.9%) from 3/60 customers (5.0%). The requests concern children's snow boots, ski goggles and ski bibs. They have `productId: null` and the offline case `missing`. The current tag contract uses `none` for these requests. The business goal is to record unmet demand without triggering a page change. [Business logic](../../../docs/BUSINESS_LOGIC.md)

## Baseline and assumptions

- The historical storefront stays fixed from 16 to 29 November 2026. Prices are in MYR. Treat the supplied merchant policies and catalog facts as authoritative. A shopper can still misunderstand a policy or miss a fact.
- Listed items have unlimited inventory. A purchase is a single-unit `buy` event at its catalog price. The dataset excludes orders and refunds. Rule settings cap bundle discounts at 20%. Every valid proposal proceeds directly to an A/B test, including a new bundle SKU, a new option or a page edit. A rule violation blocks the proposal.
- All 60 authored conversations are included. The other 420 sessions have no enquiry. Quiet sessions select among the 18 catalog entries. The generator samples clicks, carts and purchases for historical traffic independently of any proposed edit.
- Of 480 sessions, **60 asked (12.5%)** and **56 bought (11.7%)**, for **RM4,152**. The 1,468 events comprise 480 views, 315 clicks, 77 asks, 116 cart additions, 56 buys and 424 departures. Each session ends once. These are deliberately seeded demo rates.
- The pack is compatible with the app loader. The scaffold uses a fixture-backed store provider until the store owner enables the pack-backed provider. No agent or experiment decision is precomputed in the runtime data.

## Rebuild, check and replay

Run from the repository root with Python 3.9 or later. The storefront and authored dialogues are the inputs. Seed 42 reproduces all four generated files byte for byte.

```sh
python3 -B data/tools/build_winter_demo.py --seed 42
python3 -B data/tools/check_winter_demo.py
python3 -B data/tools/replay_winter_bundle.py
```

After installing the project dependencies with `npm ci`, run the loader and TypeScript contract check with `npx --no-install tsx --tsconfig server/tsconfig.json data/tools/check_winter_contracts.mts`.

The Python checker rebuilds to a temporary directory, compares the outputs, and checks timestamps, references, funnel exits, sale values and the distinct-customer thresholds. To explore another seed, use `--output-root /tmp/winter-demo-trial` with the build command. This writes the generated observations under the supplied directory.

With the pack-backed store provider and agent logic enabled, start the service with `SHLOOP_PACK=winter_demo npm run dev:server`. Then send the chronological buyer messages through the agent endpoint.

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
