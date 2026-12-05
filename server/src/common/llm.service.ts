import { Injectable } from '@nestjs/common';
import OpenAI from 'openai';

@Injectable()
export class LlmService {
  private readonly client = process.env.LLM_API_KEY ? new OpenAI({
    apiKey: process.env.LLM_API_KEY,
    baseURL: process.env.LLM_BASE_URL || undefined,
  }) : undefined;
  readonly enabled = Boolean(this.client);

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

  chat(system: string, user: string): Promise<string> { return this.complete(system, user, false); }
  async json<T>(system: string, user: string): Promise<T> {
    return JSON.parse(await this.complete(system, user, true));
  }
}
