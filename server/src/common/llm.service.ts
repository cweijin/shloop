import { Injectable, type OnModuleInit } from '@nestjs/common';
import { setTimeout as delay } from 'node:timers/promises';
import OpenAI from 'openai';
import { codexTimeoutMs, codexVersion, runCodexJson } from './codex-harness.js';
import { classifyWithDecisions } from './decision-tagger.js';
import { hostedModels, HostedModelError, modelMode, RouteCounters, safeModelError, type HostedEngine } from './model-runtime.js';

export interface LlmOptions<T = unknown> {
  route: 'decisions' | 'codex';
  schema?: Record<string, unknown>;
  validate?: (value: T) => boolean | void;
}

const textSchema = { type: 'object', properties: { text: { type: 'string' } }, required: ['text'], additionalProperties: false };
const preflightSchema = { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'], additionalProperties: false };

@Injectable()
export class LlmService implements OnModuleInit {
  readonly mode = modelMode();
  private readonly client = this.mode === 'auto' && process.env.LLM_API_KEY ? new OpenAI({
    apiKey: process.env.LLM_API_KEY, baseURL: process.env.LLM_BASE_URL || undefined, logLevel: 'off',
  }) : undefined;
  private readonly hostedKey = this.mode === 'off' ? '' : process.env.OPENAI_API_KEY?.trim() ?? '';
  private readonly hosted = this.hostedKey ? new OpenAI({ apiKey: this.hostedKey, baseURL: 'https://api.openai.com/v1',
    timeout: 30_000, maxRetries: 0, logLevel: 'off' }) : undefined;
  private readonly routes = { decisions: new RouteCounters(), astra: new RouteCounters() };
  private cliVersion: string | null = null;
  readonly agentRoutes = Boolean(this.hosted);
  readonly enabled = Boolean(this.client || this.hosted);

  async onModuleInit() {
    if (this.mode !== 'required') return;
    if (!this.hosted) throw new Error('Required model mode needs OPENAI_API_KEY');
    codexTimeoutMs();
    try { this.cliVersion = await codexVersion(); }
    catch { throw new Error('Required model mode needs a working Codex CLI (codex --version)'); }
  }

  counters() {
    return { decisions: this.routes.decisions.snapshot('decisions'), astra: this.routes.astra.snapshot('astra') };
  }

  /** One retry belongs here so transport, parsing and stage validation share the same request budget. */
  private async hostedRequest<T>(engine: HostedEngine, run: () => Promise<T>, validate?: LlmOptions<T>['validate']): Promise<T> {
    const counters = this.routes[engine];
    for (let attempt = 0; ; attempt++) {
      if (attempt) {
        await delay(200 + Math.floor(Math.random() * 150));
        counters.retries++;
      }
      const start = performance.now();
      counters.calls++;
      try {
        const value = await run();
        if (validate) {
          try { if (validate(value) === false) throw new Error(); }
          catch { throw new HostedModelError('invalid_response'); }
        }
        counters.successes++;
        return value;
      } catch (error) {
        counters.failures++;
        if (attempt) throw safeModelError(error);
      } finally {
        counters.recordLatency(performance.now() - start);
      }
    }
  }

  private async complete(system: string, user: string, json: boolean) {
    if (this.mode === 'off') throw new Error('Model mode is off');
    if (!this.client) throw new Error('LLM_API_KEY is missing');
    const model = process.env.LLM_MODEL;
    if (!model) throw new Error('LLM_MODEL is missing');
    try {
      const result = await this.client.chat.completions.create({
        model, messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
        ...(json && { response_format: { type: 'json_object' as const } }),
      });
      const text = result.choices[0]?.message.content;
      if (!text) throw new HostedModelError('invalid_response');
      return text;
    } catch (error) { throw safeModelError(error); }
  }

  private async hostedText(system: string, user: string): Promise<string> {
    const result = await runCodexJson<{ text: string }>(this.hostedKey, system, user, textSchema,
      usage => this.routes.astra.recordUsage(usage));
    if (typeof result?.text !== 'string' || !result.text.trim()) throw new HostedModelError('invalid_response');
    return result.text;
  }

  chat(system: string, user: string): Promise<string> {
    if (this.hosted && !(this.client && process.env.LLM_MODEL)) {
      return this.hostedRequest('astra', () => this.hostedText(system, user));
    }
    return this.complete(system, user, false);
  }

  async json<T>(system: string, user: string, options?: LlmOptions<T>): Promise<T> {
    if (this.mode === 'off') throw new Error('Model mode is off');
    if (options) {
      const client = this.hosted;
      if (!client) throw new Error('Hosted agent routes require OPENAI_API_KEY');
      if (options.route === 'decisions') {
        return this.hostedRequest('decisions', async () => await classifyWithDecisions(client, system, user,
          usage => this.routes.decisions.recordUsage(usage)) as T, options.validate);
      }
      const schema = options.schema;
      if (options.route !== 'codex' || !schema) throw new Error('A Codex route requires an output schema');
      return this.hostedRequest('astra', () => runCodexJson<T>(this.hostedKey, system, user, schema,
        usage => this.routes.astra.recordUsage(usage)), options.validate);
    }
    if (this.hosted && !(this.client && process.env.LLM_MODEL)) {
      return this.hostedRequest('astra', async () => {
        const text = await this.hostedText(system + ' Serialize the complete JSON answer as a JSON string in the text field.', user);
        try { return JSON.parse(text) as T; } catch { throw new HostedModelError('invalid_response'); }
      });
    }
    const text = await this.complete(system, user, true);
    try { return JSON.parse(text) as T; } catch { throw new HostedModelError('invalid_response'); }
  }

  async preflight() {
    const probe = async (engine: HostedEngine) => {
      const model = hostedModels[engine];
      if (!this.hosted) return { ok: false, latencyMs: 0, model };
      const start = performance.now();
      let ok = false;
      try {
        if (engine === 'decisions') {
          await this.json('Classify the latest buyer message.', JSON.stringify({
            latest: { text: 'Thank you.', productId: null }, earlier: [], catalog: [],
          }), { route: 'decisions' });
        } else {
          this.cliVersion ??= await codexVersion();
          await this.json<{ ok: boolean }>('Return ok true.', '{}',
            { route: 'codex', schema: preflightSchema, validate: value => value?.ok === true });
        }
        ok = true;
      } catch { /* API probes return an engine-specific success flag. */ }
      return { ok, latencyMs: Math.round(performance.now() - start), model };
    };
    const [decisions, astra] = await Promise.all([probe('decisions'), probe('astra')]);
    return { decisions, astra: { ...astra, cliVersion: this.cliVersion }, mode: this.mode };
  }
}
