import { Injectable, type OnModuleInit } from '@nestjs/common';
import OpenAI from 'openai';
import { codexVersion, runCodexJson } from './codex-harness.js';
import { classifyWithDecisions } from './decision-tagger.js';
import { astraEffort, astraModel, astraTimeoutMs, codexAvailable, decisionsModel, decisionsTimeoutMs, engineMode } from './engine-config.js';
import { EngineFailure, EngineRunner } from './engine-runner.js';

export interface LlmOptions<T = unknown> {
  route: 'decisions' | 'codex';
  schema?: Record<string, unknown>;
  effort?: string;
  validate?: (value: T) => boolean | void;
}

const textSchema = { type: 'object', properties: { text: { type: 'string' } }, required: ['text'], additionalProperties: false };
const probeSchema = { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'], additionalProperties: false };

function parseJson<T>(text: string, message: string): T {
  try { return JSON.parse(text); } catch { throw new EngineFailure('invalid_response', message); }
}

@Injectable()
export class LlmService implements OnModuleInit {
  readonly mode = engineMode();
  private readonly hostedKey = process.env.OPENAI_API_KEY?.trim() ?? '';
  private readonly timeoutMs = astraTimeoutMs();
  private cliVersion: string | null = null;
  private readonly genericModel = process.env.LLM_MODEL?.trim();
  private readonly client = this.mode === 'auto' && process.env.LLM_API_KEY ? new OpenAI({
    apiKey: process.env.LLM_API_KEY, baseURL: process.env.LLM_BASE_URL || undefined, maxRetries: 0, logLevel: 'off',
  }) : undefined;
  private readonly hosted = this.mode !== 'off' && this.hostedKey
    ? new OpenAI({ apiKey: this.hostedKey, baseURL: 'https://api.openai.com/v1', timeout: decisionsTimeoutMs, maxRetries: 0, logLevel: 'off' })
    : undefined;
  readonly agentRoutes = Boolean(this.hosted);
  readonly enabled = Boolean(this.client || this.hosted);
  private readonly routes = { generic: new EngineRunner(), decisions: new EngineRunner(), codex: new EngineRunner() };

  async onModuleInit() {
    astraEffort();
    if (this.mode !== 'required') return;
    if (!this.hosted) throw new Error('Required model mode needs OPENAI_API_KEY');
    try { this.cliVersion = await codexVersion(); }
    catch { throw new Error('Required model mode needs a working Codex CLI (codex --version)'); }
  }

  diagnostics() {
    return { preflight: { mode: this.mode, keyAvailable: Boolean(this.hostedKey), codexAvailable: !!this.cliVersion || codexAvailable(),
      decisionsTimeoutMs, astraTimeoutMs: this.timeoutMs }, routes: { decisions: this.routes.decisions.report(decisionsModel),
      codex: this.routes.codex.report(astraModel()), generic: this.routes.generic.report(this.client ? this.genericModel ?? null : null) } };
  }

  counters() {
    return { decisions: this.routes.decisions.counters(decisionsModel), astra: this.routes.codex.counters(astraModel()) };
  }

  private async complete(system: string, user: string, json: boolean) {
    if (!this.client) throw new EngineFailure('configuration', 'LLM_API_KEY is missing');
    if (!this.genericModel) throw new EngineFailure('configuration', 'LLM_MODEL is missing');
    const result = await this.client.chat.completions.create({
      model: this.genericModel,
      messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
      ...(json && { response_format: { type: 'json_object' as const } }),
    });
    const text = result.choices[0]?.message.content;
    if (!text) throw new EngineFailure('invalid_response', 'The model returned no content');
    return text;
  }

  private async hostedText(system: string, user: string): Promise<string> {
    const result = await runCodexJson<{ text: string }>(this.hostedKey, system, user, textSchema, this.timeoutMs,
      usage => this.routes.codex.recordUsage(usage));
    if (typeof result?.text !== 'string' || !result.text.trim()) throw new EngineFailure('invalid_response', 'Codex returned no text');
    return result.text;
  }

  private get defaultRoute() {
    return this.hosted && !(this.client && this.genericModel) ? 'codex' : 'generic';
  }

  async chat(system: string, user: string): Promise<string> {
    if (this.mode === 'off') throw new EngineFailure('disabled', 'Model mode is off');
    const route = this.defaultRoute;
    return this.routes[route].run(() => route === 'codex' ? this.hostedText(system, user) : this.complete(system, user, false), route === 'codex');
  }

  async json<T>(system: string, user: string, options?: LlmOptions<T>): Promise<T> {
    if (this.mode === 'off') throw new EngineFailure('disabled', 'Model mode is off');
    const route = options?.route ?? this.defaultRoute;
    if (route === 'generic') {
      return this.routes.generic.run(async () => parseJson<T>(await this.complete(system, user, true), 'Model returned invalid JSON'), false);
    }
    const client = this.hosted;
    if (!client) throw new EngineFailure('configuration', 'Hosted agent routes require OPENAI_API_KEY');
    if (route === 'decisions') {
      return this.routes.decisions.run(async () => await classifyWithDecisions(client, system, user,
        usage => this.routes.decisions.recordUsage(usage)) as T, true, options?.validate);
    }
    if (!options) {
      return this.routes.codex.run(async () => {
        const text = await this.hostedText(system + ' Serialize the complete JSON answer as a JSON string in the text field.', user);
        return parseJson<T>(text, 'Codex returned invalid JSON text');
      }, true);
    }
    const schema = options.schema;
    if (!schema) throw new EngineFailure('invalid_input', 'A Codex route requires an output schema');
    const override = options.effort === undefined ? [] as const : [astraEffort(options.effort)] as const;
    return this.routes.codex.run(() => runCodexJson<T>(this.hostedKey, system, user, schema, this.timeoutMs,
      usage => this.routes.codex.recordUsage(usage), ...override), true, options.validate);
  }

  async preflight() {
    const probe = async (engine: 'decisions' | 'astra') => {
      const model = engine === 'decisions' ? decisionsModel : astraModel();
      if (!this.hosted) return { ok: false, latencyMs: 0, model };
      const start = performance.now();
      let ok = false;
      let errorClass: string | undefined;
      try {
        if (engine === 'decisions') {
          await this.json('Classify the latest buyer message.', JSON.stringify({
            latest: { text: 'Thank you.', productId: null }, earlier: [], catalog: [],
          }), { route: 'decisions' });
        } else {
          this.cliVersion ??= await codexVersion();
          await this.json<{ ok: boolean }>('Return ok true.', '{}',
            { route: 'codex', schema: probeSchema, validate: value => value?.ok === true });
        }
        ok = true;
      } catch (error) {
        errorClass = error instanceof EngineFailure ? error.errorClass : 'unavailable';
      }
      return { ok, latencyMs: Math.round(performance.now() - start), model, ...(errorClass && { errorClass }) };
    };
    const [decisions, astra] = await Promise.all([probe('decisions'), probe('astra')]);
    return { decisions, astra: { ...astra, cliVersion: this.cliVersion }, mode: this.mode };
  }
}
