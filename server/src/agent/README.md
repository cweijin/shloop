# Shloop improvement agent

The agent turns repeated buyer questions into testable catalog changes. The shared services own experiment assignment, shopper demand, statistical evaluation and store publication.

## Run with the winter demo

Start the API from the repository root with an empty state directory for an independent run. With the model disabled, the keyword tagger and catalog-backed planner work locally.

```sh
SHLOOP_PACK=winter_demo SHLOOP_STATE_DIR="$(mktemp -d)" npm run dev:server
```

From a second terminal, establish a baseline of independent visits, then send the public buyer messages. A fresh store has zero completed sessions and waits for traffic before opening a trial.

```sh
npm run simulate -- --buyers 3000 --batch 100 --seed 0 --api http://localhost:3000
curl -sS -H 'Content-Type: application/json' --data-binary @data/packs/winter_demo/messages.json http://localhost:3000/api/agent/messages
npm run simulate -- --buyers 100 --twins --product thermal_top --seed 1 --api http://localhost:3000
curl -sS http://localhost:3000/api/agent/issues
curl -sS http://localhost:3000/api/agent/topics
curl -sS http://localhost:3000/api/agent/proposals
curl -sS 'http://localhost:3000/api/agent/history?productId=thermal_long_johns&topic=bundle_offer'
```

## From intake to a lesson

1. For each new message, the agent chooses one of six topics using the shared `LlmService` when enabled, with a local keyword fallback. Equal message IDs are idempotent. Five distinct customers with the same product and actionable topic open an issue. A neutral message contributes zero to the count.
2. The agent diagnoses the gap from the triggering quotes and the current catalog. It builds grounded changes to a name, description, FAQ, bundle or option group. Both pricing and quantities come from the seller’s catalog and the requested basket. In the winter demo, one pair of long johns and two pairs of crew socks cost RM83 separately. At the permitted 20% discount, the proposed set costs RM66.40.
3. Validation returns `pass` or `fail`. Each valid, measurable proposal emits `agent.proposal.validated` once for the shared A/B queue. A rejected proposal records its violations and emits `agent.proposal.rejected`. Hard seller constraints apply regardless of the model’s assessment. An additional written instruction whose compliance cannot be established blocks the change.
4. The shared simulator supplies demand independently. Buyer quotes stay with diagnosis and regression checks. The agent saves every `abtest.experiment.evaluated` look with its experiment ID, look number, significance threshold, primary evidence, guardrails and provisional decision. A first-look hold leaves the same trial running.
5. The shared evaluator invokes `AnalyticsApi.decide()` and emits `abtest.experiment.decided` when the trial is final. The agent records that decision and its rationale. A final hold or demotion allows a different grounded attempt. A promotion closes that cycle. The store owns publication. When available, agent history includes the published version ID.

The agent journal stores one file per store under `SHLOOP_STATE_DIR/agent/`. It restores tags, counts, proposals, recorded looks and lessons. It deduplicates replayed events. An outstanding trial waits for its final shared event after a restart. The agent never infers a terminal decision from an intermediate look or starts a replacement experiment on boot.

## Read buyer and test questions

`GET /api/agent/questions` returns an array of `{ message: Message, tags: TagResult[] }` in journal order. Each message ID appears once. Reads use the saved classifications, including after a restart.

| Query parameter | Behavior |
| --- | --- |
| `source` | Defaults to `all`. Use `buyers` for messages without an experiment ID and `tests` for messages with one. |
| `limit` | A positive decimal integer up to 1000. Defaults to 200. |
| `after` | A saved message ID. The page begins after that message’s position in the whole journal, even when the cursor belongs to another source. |

For the next page, pass the last returned `message.id` as `after`. An empty page is `[]`. Invalid values, unknown message IDs, repeated parameters and unsupported parameters return HTTP 400.

## Winter demo regression

With the full 133-message winter pack and the model disabled, the tagger finds four groups at or above five distinct buyers.

| Product | Topic | Customers |
| --- | --- | ---: |
| Thermal Crew Top | Unclear product description | 11 |
| Head-to-Toe Winter Set | Misleading product name | 11 |
| Thermal Duo | Requested component swap | 13 |
| Thermal Long Johns | New bundle offer | 7 |

Use `GET /api/agent/tags` for individual classifications and `GET /api/agent/history` for proposals, validation, recorded looks and final lessons. Run `npm run test -w server -- src/agent` to exercise this path against the shared services.

## Evidence and trial eligibility

Only buyer demand opens an issue. Assigned test questions stay with the owning experiment, grouped by arm and catalog fact. The shared simulator’s identifiable unassigned visits supply a baseline without opening issues. A retry retains the original buyer evidence and at most five labelled test samples. A description starts with one edit covering the catalog facts buyers asked about, ordered by distinct buyers. A size selector supplies no sizing claim.

Before enrolling a trial the agent counts completed unassigned sessions on the target pages. For clarity it multiplies the observed question rate by the share of evidence questions the candidate leaves unanswered. For conversion it estimates how many remaining nonbuyers could buy if their requested option or basket became available. These are predicted rates. The shared evaluator decides using observed A/B results.

`GET /api/agent/issues` shows issues parked before enrollment. A `not_measurable` entry includes baseline counts, predicted rates, planned shoppers per arm and the two-proportion z score. A trial needs |z| ≥ 2.24 at twice the configured per-arm target. An `exhausted` entry retains the covered facts and waits for a new grounded buyer need or a changed catalog entry. Pending edits to the same product field wait for the active trial's final decision, then read the current page.


## Hosted models

Set `OPENAI_API_KEY` in the server environment and put the Codex CLI on PATH. OpenAI Decisions (`gpt-6-luna`) tags buyer messages. Codex handles planning, written seller rules, simulated page judgments and lessons with the configured model. The agent stores which route answered. All prompts ship as TypeScript.

| Setting | Default when unset | Recommended for the hosted winter_demo recording |
| --- | --- | --- |
| `SHLOOP_ASTRA_MODEL` | `gpt-6.2-astra` | `gpt-6.2-sol` |
| `SHLOOP_ASTRA_EFFORT` | `xhigh` | `high` for planning, seller checks and lessons |
| `SHLOOP_ASTRA_JUDGE_EFFORT` | Inherits `SHLOOP_ASTRA_EFFORT` | `low` for shopper page judgments |
| `SHLOOP_MEASURE_GATE` | Enabled | `off` to bypass the pre-test forecast and the launcher's baseline seeding |
| `SHLOOP_PLAN_TOP` | `0` (unlimited) | `6` largest groups by distinct real buyers |

With the gate enabled, a fresh store can wait for completed baseline sessions. With the gate off, grounded proposals can enter A/B testing before any visits. Actual shopper traffic, seller validation and the final evaluator decision still determine publication.
