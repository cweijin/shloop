# Shloop merchant dashboard

## Record a hosted Agentic Loop run

Start `SHLOOP_PACK=winter_demo npm run demo` from the repository root with a local `OPENAI_API_KEY` and Codex on PATH. Configure the recording settings below in the server environment before starting. The launcher prints the **Agentic Loop** URL once the dashboard is connected. After the public questions finish importing, choose **Start simulation**. On a second device, use `npm run demo -- --host <local-IP>` and open the printed address.

| Setting | Default | Recording |
| --- | --- | --- |
| `SHLOOP_ASTRA_MODEL` | `gpt-6.2-astra` | `gpt-6.2-sol` for Codex calls |
| `SHLOOP_ASTRA_EFFORT` | `xhigh` | `high` |
| `SHLOOP_ASTRA_JUDGE_EFFORT` | Inherits the global effort | `low` for page judgments |
| `SHLOOP_MEASURE_GATE` | Enabled | `off` to start without seeded baseline visits |
| `SHLOOP_PLAN_TOP` | `0` (unlimited) | `6` largest groups by distinct real buyers |

## Development setup

Run these commands from the repository root. With nvm, run `nvm install` first to select the Node 22 release specified in `.nvmrc`.

```sh
npm ci
npm run dev
```

Open [the dashboard](http://localhost:3001). Next.js forwards requests under `/api` to NestJS on port 3000.

Choose **Demo data** in the sidebar to explore the Figma example. The demo includes 18 catalog items, 115 buyer questions, four A/B tests and 60 days of synthetic shopping activity. Revenue and the activity table use the same events. The time window ends on 3 December 2026 for repeatable comparisons. The demo shows one active A/B test at a time. Valid page changes await that slot automatically. Catalog rollbacks are saved in this browser. To start with the example selected and run the frontend alone, use `npm run dev:web:fixtures`.

Choose **Connected API** to use the local server. Agentic Loop and Shop events poll once a second while the tab is visible. When you return to a backlog, Shop events requests consecutive pages of 100 arrivals until it catches up, then resumes its one-second interval. Other active views refresh every 15 seconds. The overview compares the current 30 Malaysia calendar days with the previous 30. Revenue sums purchase values in MYR. Orders count purchases. Conversion and click-through count distinct purchasing or clicking sessions as a share of sessions. The dashboard displays an em dash when a rate has no denominator.

On **Agentic Loop**, choose **Start simulation**. With **Connected API**, the dashboard runs the existing shopper CLI against the configured API in eight short cohorts. Shoppers visit the Thermal Crew Top, ask questions, and enter eligible A/B tests. The agent consumes their questions through tracking. The run continues as you browse Shop events, Buyer questions, AI suggestions, and A/B tests. **Run again** adds fresh traffic to the same store. For a production dashboard, set `SHLOOP_API` when running `npm run build -w web`. Both the dashboard proxy and the simulator use that destination for the lifetime of the build. The launcher uses the local repository checkout with the server workspace dependencies installed.

With **Demo data**, the same button replays the Legs Warm Set example in about 16 seconds. Follow the buyer count, the proposed sock swap, its validation, and the recorded A/B comparison. Shop events and the business overview also replay the final day of sample traffic. You can switch pages during the replay and restart it for the next judge.

**View loop history** on Agentic Loop opens the current Malaysia calendar month. Choose an earlier month and expand an attempt to read its recorded change, validation and available A/B outcome. Each attempt is filed under the date of its proposal. A journal-enabled API saves attempts automatically, even while the dashboard is closed. Keep the same store and `SHLOOP_STATE_DIR` across restarts. The journal lives under `state/agent/` by default. In a container, mount the state directory on a persistent volume. Older APIs show a session-only notice.

| Screen | Nest input |
| --- | --- |
| Revenue and initial shop event snapshot | GET /api/tracking/events (ShopEvent array) |
| Live shop events | `GET /api/tracking/events/changes?after=<last-event-id>&limit=100` (next arrivals in append order) |
| Products and versions | GET /api/store and /api/store/versions |
| Buyer question categories, individual questions and evidence | GET /api/agent/questions. Earlier servers supply examples through GET /api/agent/topics. |
| Suggestions and Agentic Loop | GET /api/agent/proposals, /api/agent/topics and /api/experiments |
| Loop history | GET /api/agent/history, /api/experiments and /api/store. Earlier servers use /api/agent/proposals. |
| A/B details | GET /api/experiments/:id and /api/experiments/:id/events |
| Catalog rollback | POST /api/store/versions/:id/rollback |

The connected server loads `data/packs/winter/` by default. To use the larger winter demo catalog with the connected server, start both apps with `SHLOOP_PACK=winter_demo npm run dev`. The tracking module owns event ingestion. A connected dashboard reads its recorded events independently of demo data. The monthly sales bars group recorded purchase revenue by Malaysia calendar month within the last 60 days. Each bar shows its covered dates. Buyer questions opens the category index. **View all questions** lists individual questions and supports search by wording, product or topic. On servers that only share topic examples, the list identifies them as examples. Full transcripts and demand categories appear when the data source supplies them.

The store module previews patches without changing the live catalog. A winning experiment saves a version only if its control version is still live when the decision arrives. Restoring a version selects that point in history, and subsequent changes descend from it. Catalog version history lives in memory for the current Nest process.

If the default ports are busy, start NestJS on port 3200 in one terminal.

```sh
PORT=3200 npm run dev:server
```

In a second terminal, start the dashboard on port 3201 and point it at that server.

```sh
SHLOOP_API=http://127.0.0.1:3200 npm run dev -w web -- --port 3201
```

Open [the alternate dashboard](http://localhost:3201) and select **Connected API** in the sidebar.

Use `npm run verify` for type checks and tests. Run `npm run build -w server` and `npm run build -w web` for production builds.
