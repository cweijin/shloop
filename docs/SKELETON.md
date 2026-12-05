# Shloop: build the empty skeleton, push it, then everyone fills in their own logic

**Who uses this:** Jing Min builds the skeleton (§1–§7) and pushes it. Everyone else reads §0, §8 and §9.
**Goal:** after one push, each person can work alone, in their own folder, for hours. They fill in function bodies
and turn `it.todo` tests into real tests, and never wait on anyone.

> Hackathon rule (FAQ 6): build on the day. This file is the plan. At 10:00, put it in the new repo as
> `docs/SKELETON.md` and have Codex build §1–§7 from it.

---

## 0. The idea in one screen

**Shloop** is a store agent for small online sellers. Buyers' questions show where a store page falls short.
Shloop tags each question as (product, topic). Once 5 different customers ask the same thing, it diagnoses the gap,
proposes one fix and checks it against the seller's rules. A failed check rejects the proposal. Every supported
change that passes goes straight to A/B testing, including new bundle SKUs and options. When the evaluator
promotes a change and its control version is still live, the store publishes it as a new version. The seller
can roll back from the Products page.

```
POST /api/agent/messages ─┐        (or an `ask` event from a shopper → tracking.question.asked)
                          ▼
 agent    tag → count → Trigger → diagnose → propose → validate ──emit──► agent.proposal.validated
                                                                                │
 abtest   start Experiment: A = StoreApi.snapshot(), B = StoreApi.preview(patches) ◄┘
             ▲  simulate.ts: POST /api/experiments/assign → GET /api/experiments/:id/store?arm= → POST /api/tracking/events
             │
 tracking append events ──emit──► tracking.events.appended
                                                                                │
 abtest   both arms ≥ N finished shoppers → AnalyticsApi.compare → decide ──emit──► abtest.experiment.decided
                                                                                │
 store    on promote: StoreApi.apply(patches) ──emit──► store.version.created ◄─┘
 agent    on decided: unhold the product; on demote, the same (product, topic) can trigger again (attempt + 1)
```

**How the skeleton keeps people apart:**
1. **The skeleton already has all the connecting code.** Modules, controllers, services, event listeners and service
   tokens are written and running. Owners only replace `throw new Error('TODO(<owner>)')` in their `logic/` files.
2. **Contracts are complete on day one.** Every type, event and token is in `server/src/contracts/`.
3. **Fakes stand in for unfinished modules.** `StoreApi` and `AnalyticsApi` start as fakes that return the sample
   data. When the real one works, its owner changes one line in their own `*.module.ts`.
4. **The dashboard runs on fixtures.** `npm run dev:web:fixtures` needs no server.
5. **Tests are the task list.** Every logic file has a spec full of `it.todo('…')` cases. Turn them green.

---

## 1. Create the repo (Jing Min, 10:00)

```bash
mkdir shloop && cd shloop && git init -b main
gh repo create shloop --private --source . --push   # after the first commit; add the 3 teammates as collaborators
```

Root files:

| File | Content |
|---|---|
| `.nvmrc` | `22` |
| `.gitignore` | `node_modules/ dist/ .next/ next-env.d.ts *.tsbuildinfo coverage/ state/ .env .env.* .DS_Store *.log` |
| `.env.example` | `LLM_API_KEY=` · `LLM_BASE_URL=` · `LLM_MODEL=` · `SHLOOP_PACK=winter` · `SHLOOP_THRESHOLD=5` · `SHLOOP_BUYERS_PER_ARM=100` · `PORT=3000` |
| `package.json` | `"private": true`, `"workspaces": ["server", "web"]`, `"engines": { "node": ">=22.12" }`, scripts below |
| `AGENTS.md` | the rules in §9, word for word |
| `docs/SKELETON.md` | this file |
| `.github/CODEOWNERS` | `/server/src/contracts/ @cweijin` · `/server/src/analytics/ @cweijin` · `/data/ @cweijin` · `/server/src/store/ @wingyi31` · `/web/ @wingyi31` · `/server/src/agent/ @<brian>` · `* @fui03` |
| `.github/workflows/verify.yml` | on `pull_request` and push to `main`: Node 22, `npm ci`, `npm run verify` |

Root `package.json` scripts:

```json
{
  "dev": "npm run start:dev -w server & npm run dev -w web",
  "dev:server": "npm run start:dev -w server",
  "dev:web": "npm run dev -w web",
  "dev:web:fixtures": "NEXT_PUBLIC_FIXTURES=1 npm run dev -w web",
  "typecheck": "npm run typecheck -w server && npm run typecheck -w web",
  "test": "npm run test -w server && npm run test -w web",
  "verify": "npm run typecheck && npm run test",
  "simulate": "npm run simulate -w server --"
}
```

## 2. Server package (`server/`)

**Install every dependency now.** Adding one later means a lockfile conflict for everyone.

```bash
npm i -w server @nestjs/common@12 @nestjs/core@12 @nestjs/platform-express@12 @nestjs/event-emitter @nestjs/swagger reflect-metadata rxjs openai
npm i -w server -D @nestjs/cli@12 @nestjs/schematics@12 @nestjs/testing@12 typescript@~6.0 vitest@4 vite tsx supertest @types/supertest @types/express @types/node@22
```

| File | Key settings |
|---|---|
| `server/package.json` | `"name": "@shloop/server"`, `"type": "module"`; scripts `start:dev: nest start --watch`, `build: nest build`, `typecheck: tsc --noEmit -p tsconfig.json`, `test: vitest run`, `simulate: tsx scripts/simulate.ts` |
| `server/tsconfig.json` | `module`/`moduleResolution: nodenext`, `target: ES2023`, `strict: true`, `strictPropertyInitialization: false`, `experimentalDecorators`, `emitDecoratorMetadata`, `resolveJsonModule`, `isolatedModules`, `skipLibCheck`, `types: ["vitest/globals","node"]`, `outDir: dist`, `rootDir: .`, include `src test scripts` |
| `server/tsconfig.build.json` | extends it; `rootDir: ./src`, `types: ["node"]`; include `src`; exclude `**/*.spec.ts test dist` |
| `server/nest-cli.json` | `sourceRoot: src`, `compilerOptions: { deleteOutDir: true, tsConfigPath: "tsconfig.build.json", assets: [{ "include": "contracts/fixtures/*.json" }] }` |
| `server/vitest.config.ts` | `test: { globals: true, include: ['src/**/*.spec.ts', 'test/**/*.spec.ts'] }` |
| `server/src/main.ts` | `import 'reflect-metadata'`; load `../../.env` with `process.loadEnvFile` if it exists; `setGlobalPrefix('api')`; `enableCors()`; Swagger at `api/docs`; listen on `PORT` (3000) |
| `server/src/app.module.ts` | `EventEmitterModule.forRoot({ wildcard: true, delimiter: '.' })` + the 7 modules. **Written once; never edited to swap fakes** |

ESM rules: relative imports end in `.js`; JSON imports use `with { type: 'json' }`; use `import.meta.dirname`.

## 3. Contracts (`server/src/contracts/`, owner Wei Jin, written in full in the skeleton)

Files: `domain.ts`, `enquiry.ts`, `experiment.ts`, `analytics.ts`, `events.ts`, `services.ts`, `fakes.ts`,
`index.ts` (re-exports all), `fixtures/*.json`. **Add-only after the push: add fields and union members, never rename or remove.**

```ts
// ───── domain.ts ─────  Money is RM, a number with 2 decimals. Ids are snake_case strings.
export type ProductId = string;
export interface Store { id: string; name: string; city: string; currency: 'MYR' }
export interface Policy { id: string; title: string; text: string }
export interface FaqItem { id: string; q: string; a: string }
export interface OptionValue { id: string; label: string; surcharge: number }
export interface OptionGroup { id: string; label: string; required: boolean; values: OptionValue[] }
export interface BundleItem { productId: ProductId; quantity: number }
export interface Product {
  id: ProductId;
  name: string;
  category: string;
  price: number;
  description: string;
  options: OptionGroup[];
  faq: FaqItem[];
  facts: Record<string, string>;      // catalog facts the agent may quote: warmth, material, care, sizes…
  bundle?: { items: BundleItem[] };   // bundles only
}
export interface StoreView { versionId: string; store: Store; products: Product[]; policies: Policy[] }

export interface UpdateContent { field: 'name' | 'description'; value: string }
export interface AddBundle { id: ProductId; name: string; description: string; items: BundleItem[]; price: number }
export type Patch =
  | { id: string; type: 'update_content'; productId: ProductId; payload: UpdateContent }
  | { id: string; type: 'add_faq'; productId: ProductId; payload: FaqItem }
  | { id: string; type: 'add_option_group'; productId: ProductId; payload: OptionGroup }
  | { id: string; type: 'add_bundle'; productId: null; payload: AddBundle };
export type PatchType = Patch['type'];

export interface StoreVersion { id: string; parentId: string | null; createdAt: string; patches: Patch[]; reason: string }

export interface DecisionRule { alpha: number; buyersPerArm: number }
export interface Rules {
  priceFloor: Record<ProductId, number>;  // nothing sells below this
  maxBundleDiscountPct: number;           // bundle price ≥ sum of its items × (1 − pct/100)
  bannedClaims: string[];                 // a page may never contain these ("waterproof", "-30°C")
  needsApproval: PatchType[];             // legacy pack field, ignored by validation
  decision: DecisionRule;
  merchantNotes?: string;                 // free text the model checks against; it can only block
}

// ───── enquiry.ts ─────
export const TOPICS = ['product_description_misleading', 'product_name_misleading', 'bundle_swap',
  'bundle_offer', 'policy_misleading', 'none'] as const;
export type Topic = (typeof TOPICS)[number];
export interface Message {
  id: string; enquiryId: string; customerId: string; productId: ProductId | null; text: string; at: string;
  experimentId?: string | null; arm?: Arm | null;
}
export interface TagResult { messageId: string; customerId: string; productId: ProductId | null; topic: Topic; confidence: number }
export interface TopicCount { productId: ProductId | null; topic: Topic; customers: number; examples: string[] }
export interface Trigger { id: string; productId: ProductId | null; topic: Topic; customers: number; messageIds: string[] }
export interface Diagnosis { id: string; triggerId: string; rootCause: string; evidence: { messageId: string; quote: string }[] }
export interface Proposal {
  id: string; trigger: Trigger; diagnosis: Diagnosis; hypothesis: string; patches: Patch[];
  attempt: number; createdAt: string;     // attempt 2+ means an earlier fix for this (product, topic) lost
}
export type VerdictStatus = 'pass' | 'fail' | 'needs_approval'; // needs_approval is retained for compatibility
export interface Verdict { proposalId: string; status: VerdictStatus; violations: string[] }

// ───── experiment.ts ─────
export type Arm = 'A' | 'B';                       // A = live store, B = live store + the proposal's patches
export const SHOP_EVENT_TYPES = ['view', 'click', 'ask', 'add_to_cart', 'buy', 'leave'] as const;
export type ShopEventType = (typeof SHOP_EVENT_TYPES)[number];
export interface ShopEvent {
  id: string; sessionId: string; experimentId: string | null; arm: Arm | null; type: ShopEventType;
  productId: ProductId | null; value: number;     // RM, > 0 only for buy
  text?: string;                                   // ask: the question
  reason?: string;                                 // leave: why
  at: string;
}
export type ShopEventInput = Omit<ShopEvent, 'id' | 'at'> & { at?: string };
export type TestKind = 'clarity' | 'conversion';   // clarity: fewer shoppers ask · conversion: more shoppers buy
export type ExperimentStatus = 'running' | 'promoted' | 'demoted' | 'held';
export interface ArmMetrics { arm: Arm; sessions: number; buyers: number; askers: number; cvr: number; questionRate: number; revenue: number }
export interface Comparison { kind: TestKind; metric: 'cvr' | 'questionRate'; a: ArmMetrics; b: ArmMetrics; lift: number; pValue: number }
export type DecisionOutcome = 'promote' | 'demote' | 'hold';
export interface Decision { outcome: DecisionOutcome; reasons: string[] }
export interface Experiment {
  id: string; proposal: Proposal; kind: TestKind; controlVersionId: string; status: ExperimentStatus;
  target: number;                                  // finished shoppers needed per arm
  finished: { A: number; B: number };              // a shopper is finished after `buy` or `leave`
  comparison: Comparison | null; decision: Decision | null; startedAt: string; finishedAt: string | null;
}

// ───── analytics.ts ─────
export interface DailyPoint { date: string; sessions: number; buyers: number; revenue: number }
export interface Overview { revenue: number; sessions: number; cvr: number; questionRate: number; daily: DailyPoint[]; versions: number }

// ───── events.ts ─────
export const EVENTS = {
  questionAsked: 'tracking.question.asked',
  eventsAppended: 'tracking.events.appended',
  proposalValidated: 'agent.proposal.validated',
  proposalNeedsApproval: 'agent.proposal.needs_approval',  // legacy event retained for compatibility
  proposalRejected: 'agent.proposal.rejected',
  experimentStarted: 'abtest.experiment.started',
  experimentDecided: 'abtest.experiment.decided',
  versionCreated: 'store.version.created',
} as const;
export type EventName = (typeof EVENTS)[keyof typeof EVENTS];
export interface EventPayloads {
  'tracking.question.asked': { message: Message };
  'tracking.events.appended': { count: number; experimentIds: string[] };
  'agent.proposal.validated': { proposal: Proposal; verdict: Verdict };
  'agent.proposal.needs_approval': { proposal: Proposal; verdict: Verdict };
  'agent.proposal.rejected': { proposal: Proposal; verdict: Verdict };
  'abtest.experiment.started': { experiment: Experiment };
  'abtest.experiment.decided': { experiment: Experiment; decision: Decision };
  'store.version.created': { version: StoreVersion };
}
export interface LoggedEvent { seq: number; at: string; name: EventName; payload: unknown }

// ───── services.ts ─────  Abstract classes used as Nest injection tokens.
export abstract class StoreApi {
  abstract snapshot(): StoreView;                               // the live store
  abstract preview(patches: Patch[]): StoreView;                // live + patches, nothing saved (arm B)
  abstract apply(patches: Patch[], reason: string): StoreVersion;
  abstract versions(): StoreVersion[];
  abstract rollback(versionId: string): StoreView;
  abstract rules(): Rules;
}
export abstract class AnalyticsApi {
  abstract summarize(events: ShopEvent[], arm: Arm): ArmMetrics;
  abstract compare(events: ShopEvent[], kind: TestKind): Comparison;   // events of one experiment, both arms
  abstract decide(comparison: Comparison, rule: DecisionRule): Decision;
  abstract overview(): Overview;
}
export abstract class ShopEventStore {
  abstract append(events: ShopEventInput[]): { accepted: ShopEvent[]; rejected: { index: number; error: string }[] };
  abstract list(filter?: { experimentId?: string; type?: ShopEventType; limit?: number }): ShopEvent[];
}
```

**`fakes.ts`:**
- `FakeStoreApi` returns `fixtures/store-view.json` and `fixtures/rules.json`. Its `preview` returns the snapshot with
  `versionId: 'preview'`. Its `apply` returns a `StoreVersion` and changes nothing.
- `FakeAnalyticsApi` returns `fixtures/comparison.json` and `fixtures/overview.json`. Its `decide` returns
  `{ outcome: 'hold', reasons: ['fake'] }`.

**`fixtures/*.json`.** Small, consistent with each other, and each one must type-check against its type:

| File | Content |
|---|---|
| `store-view.json` | Kabus Travel Wear, 4 products (`thermal_top`, `fleece_leggings`, `wool_socks`, `bundle_starter` with items), 2 policies |
| `rules.json` | price floors for all 4, `maxBundleDiscountPct: 15`, 2 banned claims, `needsApproval: []`, `decision: { alpha: 0.05, buyersPerArm: 100 }` |
| `messages.json` | 7 messages: 5 customers asking whether `thermal_top` is warm enough for Japan in January, plus 2 others |
| `topics.json` | `TopicCount[]` for those messages |
| `proposal.json` | `{ proposal, verdict }` adding warmth facts to `thermal_top`'s description |
| `experiment.json`, `comparison.json` | One running and one promoted experiment for that proposal |
| `shop-events.json` | About 30 events, both arms |
| `overview.json` | One `Overview` with 7 `daily` points |

## 4. Common (`server/src/common/`, owner Jing Min, **real code in the skeleton**)

`CommonModule` is `@Global()` and exports all four services.

| File | What it does |
|---|---|
| `llm.service.ts` | `enabled: boolean` (true when `LLM_API_KEY` is set). `chat(system: string, user: string): Promise<string>` and `json<T>(system: string, user: string): Promise<T>` through the `openai` client (`LLM_BASE_URL`, `LLM_MODEL`). Throws when disabled; callers check `enabled` and fall back to keyword or template code |
| `event-bus.service.ts` | `emit<N extends EventName>(name: N, payload: EventPayloads[N]): void` wraps `EventEmitter2`. Listeners use `@OnEvent(EVENTS.x)` |
| `event-log.service.ts` | `@OnEvent('**')` keeps every event as a `LoggedEvent`; `list(): LoggedEvent[]` |
| `events.controller.ts` | `GET /api/events` |
| `pack.service.ts` | `load(): { store, products, policies, rules, messages }` from `data/packs/$SHLOOP_PACK/{store,products,policies,rules,messages}.json`. **If that folder is missing, it loads the contracts fixtures**, so the skeleton runs before Wei Jin's data lands |

## 5. Modules: connecting code is real, logic is TODO

Every module has the same layout:

```
<module>/
  <module>.module.ts       providers + the token (fake or real)
  <module>.controller.ts   routes; calls the service; real
  <module>.service.ts      state + event listeners; calls logic/; real
  logic/<name>.ts          exported pure functions with final signatures; body: throw new Error('TODO(<owner>)')
  logic/<name>.spec.ts     describe(...) with the it.todo cases from §8
```

`StoreModule`, `AnalyticsModule` and `TrackingModule` are `@Global()` and export their token, so nobody imports
another module.

Two rules keep one person's TODO from breaking another person's endpoint:
- **Controllers and other modules use the token** (`StoreApi`, `AnalyticsApi`), never the concrete service. While
  the fake is wired, everything works even though the real service's logic still throws `TODO`.
- **Every `@OnEvent` handler wraps its body in `try/catch` and logs the error.** A listener that throws never fails
  the endpoint that emitted the event. For example, `POST /api/tracking/events` keeps working while the agent's
  tagger is still TODO.

### 5.1 `store/` (Wing Yi)

| File | Skeleton content |
|---|---|
| `store.module.ts` | provides `StoreService` and `{ provide: StoreApi, useClass: FakeStoreApi }`. **Wing Yi changes this to `useExisting: StoreService` when ready** |
| `store.service.ts` | `implements StoreApi`. Base view from `PackService`; `versions: StoreVersion[]`; methods call the logic below; `apply` emits `store.version.created` |
| `store.listener.ts` | `@OnEvent(EVENTS.experimentDecided)`: if `promote` → `StoreApi.apply(experiment.proposal.patches, 'experiment <id> promoted')` |
| `store.controller.ts` | injects `StoreApi` (so it serves the fake until the swap): `GET /api/store` · `GET /api/store/products/:id` · `POST /api/store/preview` (body `{ patches }`) · `GET /api/store/versions` · `POST /api/store/versions/:id/rollback` |
| `logic/apply-patches.ts` | `export function applyPatches(view: StoreView, patches: Patch[], versionId: string): StoreView` |
| `logic/versions.ts` | `export function newVersion(parentId: string \| null, patches: Patch[], reason: string, now: string): StoreVersion` · `export function viewAt(base: StoreView, versions: StoreVersion[], versionId: string): StoreView` |

### 5.2 `agent/` (Brian)

| File | Skeleton content |
|---|---|
| `agent.module.ts` | provides `AgentService` |
| `agent.service.ts` | State: `messages`, a `TriggerCounter`, `proposals: { proposal, verdict }[]`, `held: Set<ProductId>`. `ingest(messages)`: tag → `counter.add` for products not held → on `Trigger` → diagnose → propose (attempt = earlier proposals for the pair + 1) → validate → emit `proposalValidated` on pass to enter A/B testing, or `proposalRejected` on fail. Listens to `tracking.question.asked` (calls `ingest`), `abtest.experiment.started` (hold) and `abtest.experiment.decided` (unhold; on demote, `counter.reset`). **Uses the template functions; Brian adds the model versions** |
| `agent.controller.ts` | `POST /api/agent/messages` (body `Message[]`) · `GET /api/agent/topics` · `GET /api/agent/proposals` |
| `logic/tagger.ts` | `export function tagByKeywords(message: Message, products: Product[]): TagResult[]` |
| `logic/trigger.ts` | `export class TriggerCounter { constructor(threshold: number); add(tag: TagResult): Trigger \| null; counts(): TopicCount[]; reset(productId: ProductId \| null, topic: Topic): void }` |
| `logic/diagnose.ts` | `export function diagnoseFromTemplate(trigger: Trigger, messages: Message[], product: Product \| undefined): Diagnosis` |
| `logic/propose.ts` | `export function proposeFromTemplate(diagnosis: Diagnosis, trigger: Trigger, store: StoreView, attempt: number): Proposal` |
| `logic/validate.ts` | `export function validateProposal(proposal: Proposal, store: StoreView, rules: Rules): Verdict` |

### 5.3 `analytics/` (Wei Jin)

| File | Skeleton content |
|---|---|
| `analytics.module.ts` | `@Global()`; provides `AnalyticsService` and `{ provide: AnalyticsApi, useClass: FakeAnalyticsApi }`. **Wei Jin swaps to `useExisting: AnalyticsService`** |
| `analytics.service.ts` | `implements AnalyticsApi` by calling the logic; `overview()` reads `ShopEventStore.list()` and `StoreApi.versions().length` |
| `analytics.controller.ts` | `GET /api/analytics/overview` |
| `logic/metrics.ts` | `export function summarize(events: ShopEvent[], arm: Arm): ArmMetrics` |
| `logic/stats.ts` | `export function twoProportionTest(x1: number, n1: number, x2: number, n2: number): { z: number; pValue: number }` |
| `logic/compare.ts` | `export function compare(events: ShopEvent[], kind: TestKind): Comparison` |
| `logic/decide.ts` | `export function decide(c: Comparison, rule: DecisionRule): Decision` |
| `logic/overview.ts` | `export function buildOverview(events: ShopEvent[], versions: number): Overview` |

### 5.4 `tracking/` (Jing Min)

| File | Skeleton content |
|---|---|
| `tracking.module.ts` | `@Global()`; provides `TrackingService` and `{ provide: ShopEventStore, useExisting: TrackingService }` |
| `tracking.service.ts` | `append`: parse each input → id + `at` → append to `state/shop-events.jsonl` and memory → emit `tracking.question.asked` for each `ask`, then `tracking.events.appended` once. `list(filter)` |
| `tracking.controller.ts` | `POST /api/tracking/events` (body `ShopEventInput[]`, returns 200 `{ accepted, rejected }`) · `GET /api/tracking/events?experimentId=&type=&limit=` |
| `logic/parse-event.ts` | `export function parseEvent(input: unknown): { ok: ShopEventInput } \| { error: string }` |
| `logic/ask-to-message.ts` | `export function askToMessage(e: ShopEvent): Message \| null` |

### 5.5 `abtest/` (Jing Min)

| File | Skeleton content |
|---|---|
| `abtest.module.ts` | provides `AbtestService` |
| `abtest.service.ts` | `@OnEvent(proposalValidated)` → `Experiment` (kind from `testKind`; target from `SHLOOP_BUYERS_PER_ARM` or `rules.decision.buyersPerArm`) → emit `started`. One running experiment at a time; later ones queue. `assign(sessionId)` → `{ experimentId, arm } \| null`. `storeFor(id, arm)` → A `snapshot()`, B `preview(patches)`. `@OnEvent(eventsAppended)` → `finishedPerArm`; when both ≥ target → `AnalyticsApi.compare` → `decide` → status → emit `decided` |
| `abtest.controller.ts` | `POST /api/experiments/assign` (body `{ sessionId }`) · `GET /api/experiments` · `GET /api/experiments/:id` · `GET /api/experiments/:id/store?arm=A\|B` · `GET /api/experiments/:id/events` |
| `logic/kind.ts` | `export function testKind(patches: Patch[]): TestKind` |
| `logic/assign.ts` | `export function assignArm(sessionId: string, experimentId: string): Arm` |
| `logic/progress.ts` | `export function finishedPerArm(events: ShopEvent[]): { A: number; B: number }` |
| `logic/shopper.ts` | `export interface Need { id: string; keywords: string[]; question: string }` · `export function simulateShopper(sessionId: string, product: Product, need: Need, rand: () => number): ShopEventInput[]` |

### 5.6 Scripts and end-to-end tests (Jing Min)

| File | Skeleton content |
|---|---|
| `server/scripts/simulate.ts` | parses `--buyers N --seed S --product ID`; loop: assign → fetch the arm's store → `simulateShopper` → POST events. Real loop; `simulateShopper` is still TODO |
| `server/test/smoke.e2e.spec.ts` | **Real test.** Boots `AppModule` with `LlmService` overridden (`enabled: false`); `GET /api/store` → 200 with 4 products; `GET /api/events` → 200 |
| `server/test/pipeline.e2e.spec.ts` | `it.todo('5 customers ask → proposal → experiment → B wins → promoted → new store version')` |

## 6. Dashboard (`web/`, owner Wing Yi, a placeholder page for every route)

```bash
npx create-next-app@latest web --ts --app --no-tailwind --no-src-dir --eslint=false --import-alias "@/*"
npm i -w web recharts
npm i -w web -D vitest@4 @vitejs/plugin-react jsdom @testing-library/react @testing-library/dom typescript@~6.0
```

| File | Skeleton content |
|---|---|
| `web/package.json` | `"name": "@shloop/web"`; `dev: next dev -p 3001`; `typecheck: tsc --noEmit`; `test: vitest run` |
| `web/tsconfig.json` | paths `"@/*": ["./*"]`, `"@contracts/*": ["../server/src/contracts/*"]`; `types: ["vitest/globals"]` |
| `web/next.config.ts` | `turbopack.root` and `outputFileTracingRoot` = repo root (the contracts live outside `web/`); `rewrites: /api/:path* → ${SHLOOP_API ?? 'http://localhost:3000'}/api/:path*` |
| `web/vitest.config.mts` | react plugin; aliases `@contracts` and `@`; `environment: 'jsdom'`, `globals: true`, include `test/**/*.test.tsx` |
| `web/lib/api.ts` | **The only place that fetches.** `get`/`post` against `/api`. When `NEXT_PUBLIC_FIXTURES === '1'`, it returns `@contracts/fixtures/*.json` instead (`[]` for a list with no fixture, `{ ok: true }` for a POST). Typed `api` object: `overview`, `products`, `versions`, `rollback`, `topics`, `proposals`, `experiments`, `experiment`, `experimentEvents`, `events` |
| `web/lib/useApi.ts` | `useApi(fn, { pollMs? })` → `{ data, error, loading }` |
| `web/components/Nav.tsx` | links to every page below |
| `web/app/layout.tsx` | Nav + `<main>` |
| `web/app/page.tsx` | Overview |
| `web/app/topics/page.tsx` | (product, topic) counts vs threshold |
| `web/app/suggestions/page.tsx` | proposals, validation results and linked experiment status |
| `web/app/experiments/page.tsx` | list |
| `web/app/experiments/[id]/page.tsx` | live A vs B, polls every 2 s |
| `web/app/products/page.tsx` | products + version history + rollback |
| `web/app/events/page.tsx` | pipeline event log |
| `web/test/pages.test.tsx` | **Real test**: every page renders in fixtures mode without throwing |

Each page is `'use client'`, calls `useApi(api.x)` and renders `<pre>{JSON.stringify(data, null, 2)}</pre>` with a
`TODO(wing-yi)` heading.

## 7. Check and push (Jing Min, by 10:45)

```bash
npm install
npm run verify              # typecheck + tests: smoke e2e and page tests pass, every it.todo shows as "todo"
npm run dev                 # http://localhost:3000/api/docs lists every route · http://localhost:3001 shows every page
npm run dev:web:fixtures    # dashboard with no server
git add -A && git commit -m "Skeleton: contracts, modules, connecting code, logic stubs, dashboard placeholders"
git push -u origin main
```

Then turn on branch protection for `main`: require a PR and the `verify` check. Post in the chat: **"Skeleton is on
main. Pull, `npm install`, branch `<name>/<thing>`, start your §8 list."**

**Codex prompt that builds §1–§7 in one go:**

```text
Read docs/SKELETON.md. Build sections 1 to 7 exactly as written: same file names, same exported names and
signatures, same routes. Contracts (§3) and common (§4) are real code. In §5, modules, controllers, services
and listeners are real code. Every function in a logic/ file keeps its signature and has the body
`throw new Error('TODO(<owner>)')`. Each logic/<name>.spec.ts imports its function and lists the cases from §8
as it.todo. Fixtures must type-check against the contracts. Do not implement any logic/ function. Finish when
`npm run verify` passes and `npm run dev` serves /api/docs and every dashboard page. Show me the file tree and
the verify output.
```

---

## 8. After the push: each person's list (work only in your folders)

Rules for everyone: replace only the `TODO` bodies; turn each `it.todo` into a passing `it`; **don't change a
signature**. If you need to, ask Wei Jin (contracts) or Jing Min (connecting code). Push small PRs. `npm run verify` must pass.

### Jing Min: lead, platform, A/B, tracking, simulator. Also merges and drives the demo.

Folders: `package*.json`, `AGENTS.md`, `server/src/{main,app.module}.ts`, `common/`, `tracking/`, `abtest/`,
`server/scripts/`, `server/test/`, `.github/`.

| File | `it.todo` cases |
|---|---|
| `tracking/logic/parse-event.ts` | accepts a valid event · rejects an unknown `type` · rejects a negative `value` · `value` must be > 0 for `buy` and 0 otherwise |
| `tracking/logic/ask-to-message.ts` | an `ask` with `text` becomes a `Message` (customerId = sessionId) · other types → null |
| `abtest/logic/kind.ts` | `update_content`/`add_faq` → clarity · `add_option_group`/`add_bundle` → conversion · mixed → conversion |
| `abtest/logic/assign.ts` | same session → same arm every time · about 50/50 over 1000 sessions |
| `abtest/logic/progress.ts` | counts sessions that reached `buy` or `leave`, per arm · a session counts once |
| `abtest/logic/shopper.ts` | if the description answers the need → no `ask`, buys with probability p · if it doesn't → asks or leaves with `reason: 'unclear:<need>'` · same seed → same events |
| `test/pipeline.e2e.spec.ts` | **M1 at 12:30**: the full loop with fake traffic, no model |

Then: `simulate.ts` reads 6–8 needs (size, warmth, material, care, delivery, swap) and runs live traffic until Ctrl+C
(`--forever`).

### Wei Jin: contracts, data, analytics. Also the pitch story.

Folders: `server/src/contracts/`, `server/src/analytics/`, `data/`.

| File | `it.todo` cases |
|---|---|
| `analytics/logic/metrics.ts` | counts sessions, buyers and askers per arm · cvr = buyers / sessions · questionRate = askers / sessions · revenue = sum of `buy.value` · ignores the other arm |
| `analytics/logic/stats.ts` | equal rates → p ≈ 1 · 50/100 vs 70/100 → p < 0.01 · n = 0 → p = 1 |
| `analytics/logic/compare.ts` | clarity uses questionRate (lower is better) · conversion uses cvr · lift = (b − a) / a |
| `analytics/logic/decide.ts` | B better at p < alpha → promote · B worse at p < alpha → demote · otherwise hold · the reasons say the numbers |
| `analytics/logic/overview.ts` | totals match `metrics` over all events · `daily` grouped by the date of `at` |

Then: swap `FakeAnalyticsApi` → `AnalyticsService` in `analytics.module.ts`.

**Data** in `data/packs/winter/` (`store.json`, `products.json`, `policies.json`, `rules.json`, `messages.json`)
in the contract shapes. The skeleton falls back to fixtures until it lands. Plant 3 gaps for the demo: (1) a
description that doesn't say how warm the product is; (2) a misleading product name; (3) customers who want to
swap a colour in a bundle. About 80 messages, each gap asked by ≥ 6 distinct customers. The answer key goes in
`data/_truth/` and is never loaded.

**Pitch:** the problem with numbers from the pack, the loop, the A/B result, and how Codex built it.

### Wing Yi: store and dashboard. Also how the demo looks.

Folders: `server/src/store/`, `web/`.

| File | `it.todo` cases |
|---|---|
| `store/logic/apply-patches.ts` | `update_content` changes the name/description · `add_faq` appends · `add_option_group` appends · `add_bundle` adds a product with `bundle.items` · doesn't mutate the input · unknown product → throws · result has the given `versionId` |
| `store/logic/versions.ts` | `newVersion` links `parentId` · `viewAt` replays patches up to that version · `viewAt(base, [], 'v0')` = base |

Then swap `FakeStoreApi` → `StoreService` in `store.module.ts`. **By 12:00**; the A/B arm B depends on `preview`.

**Dashboard** (on fixtures until the API is live). Build the pages in demo order:
1. **Topics**: counts against the threshold, with the questions customers asked.
2. **Suggestions**: before/after diff of the patches, the hypothesis, any validation failures and the status of the linked A/B test.
3. **Experiments/[id]**: live A vs B (finished shoppers, CVR, question rate, p-value, the decision). **This is the money shot.**
4. **Products**: version history with reasons, plus rollback.
5. **Overview**.

### Brian: the agent. Also answers "can it be trusted?" in Q&A.

Folder: `server/src/agent/`.

| File | `it.todo` cases |
|---|---|
| `agent/logic/tagger.ts` | "warm enough for Japan?" about a product → `product_description_misleading` · "can I swap the colour in the bundle" → `bundle_swap` · small talk → `none` · a product named in the text is found even when `productId` is null |
| `agent/logic/trigger.ts` | the same customer counts once · fires exactly when the threshold is reached, not again · `reset` lets it fire again · `counts()` sorted by customers |
| `agent/logic/diagnose.ts` | evidence quotes come from the messages · rootCause names the product and topic |
| `agent/logic/propose.ts` | description gap → `update_content` using `product.facts` only · bundle_swap → `add_option_group` · `add_bundle` price = sum × (1 − maxBundleDiscountPct/100), rounded to 2 decimals · **never a number that isn't in the catalog or rules** |
| `agent/logic/validate.ts` | price under the floor → fail · banned claim → fail · valid new bundle SKU or option → pass, including with a legacy `needsApproval` entry · lists every violation |

Then the model versions in `agent/logic/model.ts`: `tagWithModel`, `diagnoseWithModel`, `proposeWithModel` (the
model writes only text; code fills prices), `ruleCheck` (the model can only block). Use them in `agent.service.ts`
when `llm.enabled`; otherwise use the templates. Prompts go in `agent/prompts/*.md`. Specs stub `LlmService`.

---

## 9. `AGENTS.md` (copy word for word into the new repo)

```markdown
# Shloop: rules for anyone (human or agent) changing this repo

Plan, folders, signatures and owners: docs/SKELETON.md.

| Folder | Owner |
|---|---|
| server/src/contracts/, server/src/analytics/, data/ | Wei Jin |
| server/src/common/, tracking/, abtest/, server/scripts/, server/test/, main.ts, app.module.ts, package*.json, .github/ | Jing Min |
| server/src/store/, web/ | Wing Yi |
| server/src/agent/ | Brian |

- Stay in your folder. Cross-module needs go through server/src/contracts/ (types, EVENTS, StoreApi, AnalyticsApi,
  ShopEventStore). Never import another module's *.service.ts or logic/.
- Contracts are add-only: add fields, never rename or remove. Only Wei Jin edits contracts/.
- Don't change a logic/ signature from docs/SKELETON.md; ask its owner.
- Swap fakes in your own *.module.ts, never in app.module.ts.
- Logic lives in logic/ as pure functions with specs next to them; services and controllers stay thin.
- Server is ESM (NestJS 12): relative imports end in .js; JSON imports use `with { type: 'json' }`;
  use import.meta.dirname.
- Model calls only through server/src/common/llm.service.ts. Check llm.enabled and fall back to keywords/templates.
  Tests stub it; never call the network in tests. Never print or commit secrets (.env is git-ignored).
- A model never invents a price, discount or claim. Prices come from the catalog and rules.json only.
- Money is RM with 2 decimals. Dates are ISO strings. Ids are snake_case.
- Never load data/_truth/ into a prompt or the app.
- Dashboard: Next.js App Router, 'use client' pages, fetch only through web/lib/api.ts; never call the model or
  read data/ from web/.
- npm run verify must pass before you push. New dependency? Ask Jing Min (shared lockfile).
- Branches <name>/<thing>, small PRs, rebase on main at every checkpoint.
```

---

## 10. Timeline (build 10:00–17:00)

| Time | Jing Min | Wei Jin | Wing Yi | Brian |
|---|---|---|---|---|
| 09:15–09:50 | Everyone reads §0, §3 and their §8 list. Agree the names. No code. Set up GitHub access, Codex and the API key | | | |
| **10:00–10:45** | **Builds the skeleton (§1–§7) and pushes** | Data pack in a scratch folder | `apply-patches` in a scratch folder, against §3/§5.1 | `tagger` + `trigger` in a scratch folder, against §3/§5.2 |
| 10:45 | **Everyone pulls**, moves scratch work into place, opens a branch | | | |
| 10:45–12:30 | tracking + abtest logic | analytics logic; data PR | store logic, swap the fake by **12:00**; dashboard on fixtures | the rest of the agent logic |
| **12:30–13:15** | **M1:** `pipeline.e2e` green, no model. Everyone fixes their own folder | | | |
| 13:15–15:00 | simulator, live traffic | swap the analytics fake; pitch slides | dashboard on the live API | model versions + prompts |
| **15:00** | **M2: full loop with the model, visible on the dashboard. Feature freeze** | | | |
| 15:00–16:00 | runs the demo twice, triages | slides and Codex story | polishes the demo screens | prompt quality on the 3 gaps |
| 16:00–16:45 | 2 timed rehearsals (about 4 min + live demo) | | | |
| 16:45–17:00 | tag `v1`, push, submit | | | |

**If you fall behind, cut in this order:** model tagging (keywords are enough) → rollback UI → Overview charts. **Never cut the live A vs B screen.**

**Keep a Codex log.** The judges score "how effectively Codex was leveraged". Each person adds 2–3 prompts and
screenshots to `docs/codex-log.md`.

**Open question for the organisers at 09:00:** can we reuse our synthetic dataset? If not, Wei Jin generates the
smaller pack in §8 with Codex.
