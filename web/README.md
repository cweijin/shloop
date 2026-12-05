# Shloop merchant dashboard

The Next.js app runs on port 3001 and proxies /api to NestJS. Use Node 22.12 or newer and run these commands from the repository root.

```sh
npm ci
npm run dev
```

Choose **Demo data** in the sidebar to explore the Figma example. The demo includes 18 catalog items, 115 buyer questions, four A/B tests and 60 days of synthetic shopping activity. Revenue and the activity table use the same events. The time window ends on 3 December 2026 for repeatable comparisons. Demo approvals and rollbacks are saved in this browser. To start with the example selected and run the frontend alone, use `npm run dev:web:fixtures`.

Choose **Connected API** to use the local server. The browser refreshes active views every 15 seconds. The overview compares the current 30 Malaysia calendar days with the previous 30. Revenue sums purchase values in MYR. Orders count purchases. Conversion and click-through count distinct purchasing or clicking sessions as a share of sessions. The dashboard displays an em dash when a rate has no denominator.

| Screen | Nest input |
| --- | --- |
| Revenue and shop events | GET /api/tracking/events (ShopEvent array) |
| Products and versions | GET /api/store and /api/store/versions |
| Buyer questions and category shortcuts | GET /api/agent/topics |
| Suggestions and approval | GET /api/agent/proposals and POST /api/agent/proposals/:id/approve |
| A/B details | GET /api/experiments/:id and /api/experiments/:id/events |
| Catalog rollback | POST /api/store/versions/:id/rollback |

Wei Jin’s winter catalog uses the existing PackService format in `data/packs/winter/`. Restart Nest after installing the pack. Until then, the connected catalog uses the server’s starter products. The tracking module owns event ingestion. A connected dashboard reads its recorded events independently of demo data. The agent’s topic response supplies distinct customer counts and example questions. Full transcripts and demand categories appear when the data source supplies them.

The store module previews patches without changing the live catalog. A promoted experiment saves a version. Restoring a version selects that point in history, and subsequent changes descend from it. Catalog version history lives in memory for the current Nest process.

If port 3000 is occupied, run the two services in separate terminals with an explicit API origin.

```sh
PORT=3100 npm run dev:server
SHLOOP_API=http://127.0.0.1:3100 NEXT_PUBLIC_FIXTURES=1 npm run dev:web
```

Use `npm run verify` for type checks and tests. Run `npm run build -w server` and `npm run build -w web` for production builds.
