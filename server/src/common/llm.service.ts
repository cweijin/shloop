import { Injectable } from '@nestjs/common';
import OpenAI from 'openai';
import { runCodexJson } from './codex-harness.js';
import { classifyWithDecisions } from './decision-tagger.js';
import { astraModel, astraTimeoutMs, codexAvailable, decisionsModel, decisionsTimeoutMs, engineMode } from './engine-config.js';
import { EngineFailure, EngineRunner } from './engine-runner.js';

export interface LlmOptions { route: 'decisions' | 'codex'; schema?: Record<string, unknown> }

const textSchema = { type: 'object', properties: { text: { type: 'string' } }, required: ['text'], additionalProperties: false };

function parseJson<T>(text: string, message: string): T {
  try { return JSON.parse(text); } catch { throw new EngineFailure('invalid_response', message); }
}

@Injectable()
export class LlmService {
  readonly mode = engineMode();
  private readonly hostedKey = process.env.OPENAI_API_KEY?.trim() ?? '';
  private readonly timeoutMs = astraTimeoutMs();
  private readonly preflight = { mode: this.mode, keyAvailable: Boolean(this.hostedKey), codexAvailable: codexAvailable(),
    decisionsTimeoutMs, astraTimeoutMs: this.timeoutMs };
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

  constructor() {
    if (this.mode === 'required' && !this.preflight.keyAvailable) throw new Error('Required model mode needs OPENAI_API_KEY');
    if (this.mode === 'required' && !this.preflight.codexAvailable) throw new Error('Required model mode needs the Codex executable on PATH');
  }

  diagnostics() {
    return { preflight: { ...this.preflight }, routes: { decisions: this.routes.decisions.report(decisionsModel),
      codex: this.routes.codex.report(astraModel), generic: this.routes.generic.report(this.client ? this.genericModel ?? null : null) } };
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
    const result = await runCodexJson<{ text: string }>(this.hostedKey, system, user, textSchema, this.timeoutMs);
    if (typeof result?.text !== 'string' || !result.text.trim()) throw new EngineFailure('invalid_response', 'Codex returned no text');
    return result.text;
  }

  private get defaultRoute() {
    return this.hosted && !(this.client && this.genericModel) ? 'codex' : 'generic';
  }

  async chat(system: string, user: string): Promise<string> {
    if (this.mode === 'off') throw new EngineFailure('disabled', 'Model calls are disabled');
    const route = this.defaultRoute;
    return this.routes[route].run(() => route === 'codex' ? this.hostedText(system, user) : this.complete(system, user, false));
  }

  async json<T>(system: string, user: string, options?: LlmOptions): Promise<T> {
    if (this.mode === 'off') throw new EngineFailure('disabled', 'Model calls are disabled');
    const route = options?.route ?? this.defaultRoute;
    return this.routes[route].run(async () => {
      if (route === 'generic') return parseJson<T>(await this.complete(system, user, true), 'Model returned invalid JSON');
      if (!this.hosted) throw new EngineFailure('configuration', 'Hosted agent routes require OPENAI_API_KEY');
      if (route === 'decisions') return await classifyWithDecisions(this.hosted, system, user) as T;
      if (!options) {
        const text = await this.hostedText(system + ' Serialize the complete JSON answer as a JSON string in the text field.', user);
        return parseJson<T>(text, 'Codex returned invalid JSON text');
      }
      if (!options.schema) throw new EngineFailure('invalid_input', 'A Codex route requires an output schema');
      return runCodexJson<T>(this.hostedKey, system, user, options.schema, this.timeoutMs);
    });
  }
}
