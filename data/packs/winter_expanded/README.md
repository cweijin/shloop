# November winter shop · 333 conversations

Select `SHLOOP_PACK=winter_expanded` for a full-month replay of Kabus Travel Wear in Puchong. It includes the 111 conversations from `winter_demo` and 222 additional English and Malay enquiries with staff replies. All 222 new threads have distinct opening questions. The expanded pack has **333 conversations, 407 buyer messages and 316 distinct buyers**. Seventeen buyers open a second conversation. Across the pack, 67 conversations have more than one buyer turn.

The shop has the same 14 individual products, four bundles, five policies and seller rules throughout November 2026. Assume the supplied policies and merchant facts are correct. A buyer can ask an ordinary packing or care question even when the page is accurate. A missing product signals unmet demand. Neither case calls for a page edit in the offline labels.

## Timing and traffic

Dates below use Malaysian time (UTC+8). Event timestamps use UTC. The expanded feed includes the original sessions and adds 1,984 visits. Routine enquiries and policy clarifications span the month. New questions about warmth, set contents and colour choices arrive from 16 November. New W05/W07 bundle requests begin on 26 November. Historical purchases use listed prices and are sampled independently of any prospective change.

| November dates | Visits | Conversations | Buyer messages | Purchases | Revenue |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1–15 | 1,152 | 105 | 119 | 107 | RM8,442 |
| 16–25 | 1,120 | 127 | 157 | 114 | RM8,853 |
| 26–29 | 567 | 71 | 97 | 52 | RM4,831 |
| 30 | 137 | 30 | 34 | 10 | RM411 |
| **Total** | **2,976** | **333** | **407** | **283** | **RM22,537** |

## Issue mix

Message shares use all 407 buyer messages. Each message has one offline topic. A conversation or buyer may raise more than one topic, so their columns overlap.

| Topic | Buyer messages | Conversations | Distinct buyers |
| --- | ---: | ---: | ---: |
| `product_description_misleading` | 47 (11.5%) | 35 | 33 |
| `product_name_misleading` | 42 (10.3%) | 33 | 31 |
| `bundle_swap` | 48 (11.8%) | 37 | 35 |
| `bundle_offer` | 38 (9.3%) | 32 | 29 |
| `policy_misleading` | 39 (9.6%) | 28 | 26 |
| `none` | 193 (47.4%) | 170 | 164 |

Of the `none` messages, 164 are routine shopping turns and 29 are missing-item requests across 27 conversations. Missing-item enquiries carry a null product ID. Examples include boot covers, electric hand warmers and a winter skirt. The four labelled groups below reach five distinct buyers for the same product and topic. Two other bundle-offer requests concern different products.

| Product and requested improvement | Conversations | Distinct buyers | Fifth distinct buyer reached on (MYT) | Message |
| --- | ---: | ---: | --- | --- |
| B01 Thermal Duo · choose navy for the second top | 37 | 35 | 17 November | `message_369_01` |
| W01 Thermal Crew Top · explain the warmth grade and layering | 35 | 33 | 18 November | `message_005_01` |
| B04 Head-to-Toe Winter Set · clarify that the jacket is separate | 33 | 31 | 18 November | `message_006_01` |
| W05 Thermal Long Johns · offer one pair with two pairs of W07 crew socks | 30 | 27 | 26 November | `message_327_01` |

In a keyword-only replay at `f750587`, the tagger matched both product and topic on 304 of 407 messages. The agent detected all four intended groups and flagged two more description issues, on the fleece jacket and Head-to-Toe set. Seller validation blocked the fleece proposal and allowed the Head-to-Toe proposal, resulting in five experiments. The offline labels above give the expected result for comparing agent versions. [Agent version used for the replay](https://github.com/cweijin/shloop/commit/f75058709be855dd7ac3c2036f8f4733ad5398ead36be18822c7fe0cb8e51d7b)

## Tables and joins

| File | Rows | Contents and join keys |
| --- | ---: | --- |
| [store.json](store.json) | 1 | Shop `id`, `name`, `city`, `currency`. |
| [products.json](products.json) | 18 | `id`, `name`, `category`, `price`, `description`, `facts`, `options`, `faq` and bundle component IDs and quantities where applicable. |
| [policies.json](policies.json) | 5 | Policy `id`, `title`, `text`. |
| [rules.json](rules.json) | 1 | Price floors, 20% bundle discount cap, banned claims, merchant notes, empty `needsApproval` and A/B decision settings. |
| [messages.json](messages.json) | 407 | Chronological buyer turns with `id`, `enquiryId`, `customerId`, nullable `productId`, `text` and `at`. Post these to the agent to preserve buyer identity across visits. |
| [enquiries.json](../../replay/winter_expanded/enquiries.json) | 333 | `id`, `customerId`, `sessionId`, nullable `productId` and 814 total `turns` with role, text and timestamp. Buyer turns join to both `messageId` and `eventId`. |
| [events.jsonl](../../replay/winter_expanded/events.jsonl) | 9,010 | `id`, `sessionId`, `type`, nullable `productId`, RM `value`, `at`, `arm`, `experimentId` and optional `text` or `reason`. Historical visits have null experiment and arm. |
| [labels.json](../../_truth/winter_expanded/labels.json) | 407 | Offline `messageId`, `productId`, expected `topic` and authored `case`. |
| [additional-dialogues.tsv](../../_truth/winter_expanded/additional-dialogues.tsv) | 274 | One new buyer/staff exchange per row. `thread` groups turns, `customer` can identify a returning buyer, `sku` links to the catalog, `case` supplies the offline label, and `buyer` and `seller` hold the text. A dash in `sku` denotes a shop-wide enquiry. |

The generator also reads the three published dialogue sources and the storefront from the smaller pack. Its 16 held-out shopper tasks can be used with either pack. [Shared catalog assumptions, source files and evaluation tasks](../winter_demo/README.md)

## Build, verify and replay

Run from the repository root. The default seed is 42. The validator rebuilds into a temporary directory, checks record links and distinct-buyer thresholds, and compares the original records with the 111-conversation pack.

```sh
python3 -B data/tools/build_winter_demo.py --pack winter_expanded
python3 -B data/tools/check_winter_demo.py --pack winter_expanded
npx --no-install tsx --tsconfig server/tsconfig.json data/tools/check_winter_contracts.mts winter_expanded
```

Start the server with `SHLOOP_PACK=winter_expanded npm run dev:server`. On a fresh local instance, send the chronological feed in six batches. Posting the corresponding historical ask events too would submit the same enquiries twice.

```sh
python3 - <<'PY'
import json
from pathlib import Path
from urllib.request import Request, urlopen

messages = json.loads(Path("data/packs/winter_expanded/messages.json").read_text())
for start in range(0, len(messages), 80):
    batch = messages[start:start + 80]
    request = Request("http://localhost:3000/api/agent/messages",
                      data=json.dumps(batch).encode(),
                      headers={"Content-Type": "application/json"})
    with urlopen(request) as response:
        print(batch[0]["id"], batch[-1]["id"], response.status)
PY
```
