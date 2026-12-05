import { Injectable } from '@nestjs/common';
import OpenAI from 'openai';
import { runCodexJson } from './codex-harness.js';
import { classifyWithDecisions } from './decision-tagger.js';

export interface LlmOptions { route: 'decisions' | 'codex'; schema?: Record<string, unknown> }

const textSchema = { type: 'object', properties: { text: { type: 'string' } }, required: ['text'], additionalProperties: false };

@Injectable()
export class LlmService {
  private readonly client = process.env.LLM_API_KEY ? new OpenAI({
    apiKey: process.env.LLM_API_KEY,
    baseURL: process.env.LLM_BASE_URL || undefined,
  }) : undefined;
  private readonly hostedKey = process.env.OPENAI_API_KEY?.trim() ?? '';
  private readonly hosted = this.hostedKey ? new OpenAI({ apiKey: this.hostedKey, baseURL: 'https://api.openai.com/v1',
    timeout: 30_000, maxRetries: 1, logLevel: 'off' }) : undefined;
  readonly agentRoutes = Boolean(this.hosted);
  readonly enabled = Boolean(this.client || this.hosted);

  private async complete(system: string, user: string, json: boolean) {
    if (!this.client) throw new Error('LLM_API_KEY is missing');
    const model = process.env.LLM_MODEL;
    if (!model) throw new Error('LLM_MODEL is missing');
    const result = await this.client.chat.completions.create({
      model,
      messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
      ...(json && { response_format: { type: 'json_object' as const } }),
    });
    const text = result.choices[0]?.message.content;
    if (!text) throw new Error('The model returned no content');
    return text;
  }

  private async hostedText(system: string, user: string): Promise<string> {
    const result = await runCodexJson<{ text: string }>(this.hostedKey, system, user, textSchema);
    if (typeof result?.text !== 'string' || !result.text.trim()) throw new Error('Codex returned no text');
    return result.text;
  }

  chat(system: string, user: string): Promise<string> {
    if (this.hosted && !(this.client && process.env.LLM_MODEL)) return this.hostedText(system, user);
    return this.complete(system, user, false);
  }

  async json<T>(system: string, user: string, options?: LlmOptions): Promise<T> {
    if (options) {
      if (!this.hosted) throw new Error('Hosted agent routes require OPENAI_API_KEY');
      if (options.route === 'decisions') return await classifyWithDecisions(this.hosted, system, user) as T;
      if (options.route !== 'codex' || !options.schema) throw new Error('A Codex route requires an output schema');
      return runCodexJson<T>(this.hostedKey, system, user, options.schema);
    }
    if (this.hosted && !(this.client && process.env.LLM_MODEL)) {
      const text = await this.hostedText(system + ' Serialize the complete JSON answer as a JSON string in the text field.', user);
      try { return JSON.parse(text) as T; } catch { throw new Error('Codex returned invalid JSON text'); }
    }
    return JSON.parse(await this.complete(system, user, true));
  }
}
