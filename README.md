# Shloop

[![Verify](https://github.com/cweijin/shloop/actions/workflows/verify.yml/badge.svg?branch=main)](https://github.com/cweijin/shloop/actions/workflows/verify.yml)

Shloop helps a merchant find and fix product pages that leave buyers asking the same question. When five distinct buyers raise the same issue about a product, Shloop proposes a catalog edit, checks it against the seller’s rules, and tests it against the live page. The seller can follow the evidence from the original questions to the A/B decision and the published store version.

The included shop, **Kabus Travel Wear**, is a fictional Malaysian winter-wear retailer. Its English and Malay conversations and its shopper traffic are synthetic. The demo exercises the publishing workflow. Its conversion and question rates describe the simulator.

## Quick start

Use **Node.js 22.12 or later** and npm. The repository pins Node 22 in `.nvmrc`. For a first run, start the 133-message demo locally with hosted calls disabled.

```sh
git clone https://github.com/cweijin/shloop.git
cd shloop
npm ci
OPENAI_API_KEY= SHLOOP_MODEL_MODE=off SHLOOP_PACK=winter_demo npm run demo
```

The launcher builds the API and dashboard, allocates local ports, and imports the pack into a fresh state directory. When it prints **Ready**, open the dashboard URL from the terminal.

1. Select **Connected API**. Open **Buyer questions** to see the messages and **Agentic Loop** to inspect the proposals.
2. Send shoppers to a running trial from a second terminal using the traffic command below. For the first trial, set `--product thermal_top`.
3. Open **A/B tests** for the two versions and their measured results. A winning change appears in **Products → Store version history**. Ctrl+C in the launcher terminal stops both services.

### Run a hosted dataset from the dashboard

Set `OPENAI_API_KEY` in the server environment or the git-ignored root `.env`. Make sure `codex --version` works on the same machine. From the repository root, run:

```sh
npm run dev:dataset
```

Open **Agentic Loop**, choose **Connected API**, select **winter_demo**, and click **Run tag + simulation**. The worker loads the pack’s shop history, tags buyer messages, and sends shoppers to up to two eligible tests at a time. Open **Agent changes** for the proposed edits or **A/B tests** for shopper counts and decisions. [Open the local dashboard](http://localhost:3231/agentic-loop)

For `winter_demo`, the expected demo is **133 messages tagged, four tests, three promotions and one hold in about three minutes**. Hosted latency and the statistical results can vary. To view the dev dashboard from another device, set `SHLOOP_DEV_ORIGINS` in the shell that starts it to the dashboard machine’s hostname or IP address (comma-separated for several). Open that address on port 3231.

OpenAI Decisions (`gpt-6-luna`) tags buyer messages. The recording configuration below uses high reasoning effort for Codex calls, including page judgements:

```sh
SHLOOP_ASTRA_MODEL=gpt-6.2-sol SHLOOP_ASTRA_EFFORT=high \
SHLOOP_MEASURE_GATE=off SHLOOP_PLAN_TOP=6 npm run dev:dataset
```

### Send traffic to another experiment

A **Running** experiment is accepting shoppers. Each version needs completed visits on an eligible product before the evaluator can act. For a store started with `npm run demo`, use a second terminal in the repository root. Set `SHLOOP_API` to the URL on the launcher's **API** line (the port below is an example).

```sh
export SHLOOP_API=http://127.0.0.1:49152/api
npm run simulate -- --product head_to_toe --twins --buyers 100 --seed 101
```

With `--twins`, 100 buyers generate 100 matched pairs. If the first look is inconclusive, send the next cohort with a **new seed**. The simulator derives buyer and pair IDs from the seed and index. Other winter demo landing products include `thermal_duo` and `thermal_long_johns`.

## How the loop works

```mermaid
flowchart LR
    A[Buyer messages] --> B[Tag by product and topic]
    B -->|5 distinct buyers| C[Diagnose and propose]
    C --> D[Check catalog facts and seller rules]
    D -->|Eligible proposal| E[Test live page A against variant B]
    E --> F[Statistical decision]
    F -->|Promote| G[Publish store version]
    F -->|Hold or demote| H[Keep original]
    G --> I[Record lesson]
    H --> I
    I -.->|Next attempt| C
```

- **Intake.** Each message is tagged in conversation context. Repeat messages from the same buyer count once toward a product/topic trigger. Neutral tags and simulation traffic contribute zero votes. Test questions are retained as evidence for the experiment that produced them.
- **Proposal.** The agent uses buyer quotes, catalog facts, policies, and earlier attempts. It can clarify a name or description, add an FAQ or option, or propose a bundle. For example, the winter catalog supports an offer of one pair of Thermal Long Johns and two pairs of Thermal Crew Socks for RM66.40. Validation checks quantities, prices, discount limits, banned claims, and written seller rules.
- **Evaluation.** Clarity tests measure the share of shoppers who ask a question. Offer and option tests measure conversion. The shared analytics module checks the primary metric, the other rate, and revenue per session. The winter rules allow two looks, normally at 100 and 200 finished shoppers per version, with a significance threshold of 0.025 per look. An inconclusive first look keeps the trial running.
- **Publication and memory.** A promotion writes a new version when the tested control is still current. A final hold or demotion keeps the original. The agent records the looks, decision, and lesson so later attempts can use the evidence. Trials with overlapping product audiences queue until the affected products are free.

## Configuration

| Setting | Default | Purpose |
| --- | --- | --- |
| `SHLOOP_PACK` | `winter` for the standalone API, `winter_train` for the launcher | Selects the public catalog, rules, policies, and buyer messages. |
| `SHLOOP_MODEL_MODE` | `auto` for the API | `off` uses local logic, `auto` allows fallbacks, and `required` enforces hosted stages. With no key or mode configured, the launcher selects `off`. A configured OpenAI key makes the launcher select `required`. |
| `SHLOOP_ASTRA_MODEL` | `gpt-6.2-astra` | Model used by the Codex CLI. |
| `SHLOOP_ASTRA_EFFORT` | `xhigh` | Global Codex effort. Accepts `minimal`, `low`, `medium`, `high`, or `xhigh`. |
| `SHLOOP_ASTRA_JUDGE_EFFORT` | Inherits global effort | Overrides effort for shopper page judgements. |
| `SHLOOP_THRESHOLD` | `5` | Distinct buyers required for the same product and actionable topic. |
| `SHLOOP_BUYERS_PER_ARM` | Pack rule (100 in the winter packs) | Finished shoppers per version at the first look. |
| `SHLOOP_MEASURE_GATE` | Enabled | `off` bypasses the baseline eligibility check and skips launcher baseline seeding. Seller validation and the A/B decision still apply. |
| `SHLOOP_PLAN_TOP` | `0` (unlimited) | Restricts planning to the N largest product/topic groups by distinct buyer count. |
| `SHLOOP_STATE_DIR` | `state/` for the standalone API | Stores events, agent history, experiments, and store versions. Use the same pack and directory to resume a standalone API run. The launcher creates a new directory each time and prints its path. |

See the [environment example](.env.example) for local configuration and the [agent guide](server/src/agent/README.md) for evidence, retries, and trial eligibility.

## Data packs

| Pack | Products | Conversations | Buyer messages | Intended use |
| --- | ---: | ---: | ---: | --- |
| `winter` | 4 | 9 | 10 | Smallest end-to-end check |
| `winter_demo` | 18 | 111 | 133 | Interactive demo with four recurring listing and bundle issues |
| `winter_expanded` | 18 | 333 | 407 | Larger November replay, including the demo conversations |
| `winter_train` | 18 | 585 | 738 | September–October development split |
| `winter_test` | 18 | 368 | 472 | November holdout for evaluating a frozen implementation |

Runtime inputs live in `data/packs/`. Replay transcripts and events live in `data/replay/`. Labels in `data/_truth/` are for offline scoring only and must stay out of prompts and application inputs. [Dataset guide and split definitions](data/README.md)

## Development and verification

Run `npm run dev` from the root for the NestJS API on port 3000 and the Next.js dashboard on port 3001. Select **Connected API** for server-backed data or **Demo data** for the separate browser fixture replay. The API exposes interactive documentation at [localhost:3000/api/docs](http://localhost:3000/api/docs).

```sh
npm run verify                          # Type-check and test both workspaces
npm run build -w server                 # Smoke commands use the built API
npm run smoke -- --pack winter_demo      # Offline end-to-end check
```

The regular smoke supports `winter` and `winter_demo`. Use `npm run smoke:split-packs` for train/test recovery checks. `npm run smoke:hosted -- --pack winter_demo` runs the strict checks with real model calls and requires the key and CLI. CI runs verification and the two regular offline smokes. [Verification workflow](.github/workflows/verify.yml)

### Inspect a run through the API

| Request | What it gives you |
| --- | --- |
| `POST /api/agent/messages` | Accepts an array in the pack’s `messages.json` format. Sending an identical message ID and payload again is safe. |
| `GET /api/agent/questions?source=buyers` | Saved buyer messages with their tags. Use the `after` cursor to page through a larger pack. |
| `GET /api/agent/history` | Proposals, seller checks, recorded looks, and lessons. |
| `GET /api/experiments` | Per-version progress, statistical decisions, and page-judgement failures. |
| `GET /api/store/versions` | Published patches and their parent versions. |
| `GET /api/agent/engines` and `GET /api/system/models/counters` | Agent stage counts and fallbacks, plus model calls, failures, retries, and latency by route. |

If a hosted page check fails, the test detail shows the error class and retry status. The original page stays live.

## How we built Shloop with Codex

The team worked with Codex agents through the issue flow in `.agents/flow`. Each issue identified one owner and one area for its pull request. CI ran verification and offline smoke checks so teammates could review changes against the same contracts. [Issue workflow](.agents/flow/README.md) · [CI checks](.github/workflows/verify.yml)

Codex also runs inside Shloop. For planning, written seller-rule checks, shopper page judgements and lessons, the server starts a single-turn Codex CLI process in a read-only sandbox and checks its output against the stage’s JSON schema. The shared statistical evaluator decides whether a change wins. [Codex harness](server/src/common/codex-harness.ts) · [A/B decision logic](server/src/analytics/logic/decide.ts)

Run `npm run smoke:hosted -- --pack winter_demo` to check model provenance end to end. A passing run requires hosted Decisions tags, Codex planning, seller checks, page judgements and lessons, with zero fallbacks.

## Repository map

| Area | Responsibility | Owner |
| --- | --- | --- |
| [Agent](server/src/agent/) | Intake, diagnosis, grounded proposals, seller checks, and lesson journal | Brian |
| [A/B tests](server/src/abtest/), [tracking](server/src/tracking/), [shared services](server/src/common/), [scripts](server/scripts/) | Assignment, shopper simulation, event ingestion, model routing, and launchers | Jing Min |
| [Analytics](server/src/analytics/), [contracts](server/src/contracts/), [datasets](data/) | Metrics, decision rules, shared types and events, and evaluation data | Wei Jin |
| [Store](server/src/store/), [dashboard](web/) | Catalog previews, version publication and rollback, and the merchant UI | Wing Yi |

For product decisions, read [Business logic](docs/BUSINESS_LOGIC.md). For module boundaries and contribution rules, see the [engineering plan](docs/SKELETON.md), [repository instructions](AGENTS.md), and [issue workflow](.agents/flow/README.md). The [dashboard guide](web/README.md) covers individual screens, and the [idea tree](ideas/README.md) tracks hypotheses and findings.
