# Shloop

Shloop groups buyer questions, proposes catalog changes that follow the seller's rules and tests those changes with simulated shoppers. The dashboard shows the experiment, its decision and the version published when a change wins.

## Run the hosted winter demo

Use Node 22, run `npm ci` in the repository root and put the Codex CLI on your PATH. Set `OPENAI_API_KEY` in the local server environment or the git-ignored root `.env`. Start the recording configuration from the repository root.

```sh
SHLOOP_PACK=winter_demo \
SHLOOP_ASTRA_MODEL=gpt-6.2-sol SHLOOP_ASTRA_EFFORT=high SHLOOP_ASTRA_JUDGE_EFFORT=low \
SHLOOP_MEASURE_GATE=off SHLOOP_PLAN_TOP=6 npm run demo
```

The launcher checks OpenAI Decisions and the configured Codex model, imports the pack's 133 messages into a fresh state directory, and prints a dashboard URL. Open **Agentic Loop** in **Connected API** mode, then choose **Start simulation** to supply experiment traffic. Ctrl+C stops both services. Without a key, `npm run demo` defaults to offline mode. Without an explicit pack it uses `winter_train`.

| Server setting | Default when unset | Recommended for the recording |
| --- | --- | --- |
| `SHLOOP_ASTRA_MODEL` | `gpt-6.2-astra` | `gpt-6.2-sol` |
| `SHLOOP_ASTRA_EFFORT` | `xhigh` | `high` |
| `SHLOOP_ASTRA_JUDGE_EFFORT` | Inherits the global effort | `low` for simulated page judgments |
| `SHLOOP_MEASURE_GATE` | Enabled | `off` skips the eligibility forecast and baseline seeding |
| `SHLOOP_PLAN_TOP` | `0` (unlimited) | `6` largest groups by distinct real buyers |

The gate controls entry to a trial. Publication still requires a decision from the A/B evaluator using observed shopper outcomes and the seller's rules. The winter packs contain synthetic buyer messages and the trials use simulated shoppers.

See the [dashboard guide](web/README.md), [agent guide](server/src/agent/README.md) and [data pack guide](data/README.md).
