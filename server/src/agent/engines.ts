import { astraModel, decisionsModel } from '../common/engine-config.js';
export { astraModel, decisionsModel };

export type ModelMode = 'off' | 'auto' | 'required';
export type Stage = 'tagging' | 'planning' | 'seller_rules' | 'lesson';
export interface EngineReceipt { by: string; model: string | null; latencyMs: number }
export interface ModelFailure extends EngineReceipt { status: 'model_failed'; errorClass: string; stage: Stage }

export function modeOf(model: { mode?: ModelMode }): ModelMode {
  return model.mode ?? (process.env.SHLOOP_MODEL_MODE as ModelMode | undefined) ?? 'auto';
}

export function receipt(by: string, start: number, model: string | null = null): EngineReceipt {
  return { by, model, latencyMs: Math.round(performance.now() - start) };
}

export class StageError extends Error {
  constructor(readonly failure: ModelFailure) { super(failure.errorClass); }
}

export function modelError(stage: Stage, start: number, error: unknown): StageError {
  const kind = error && typeof error === 'object' && 'errorClass' in error ? error.errorClass : undefined;
  const errorClass = ['timeout','invalid_response','unavailable','authentication','quota_exceeded','rate_limit','provider_error'].includes(String(kind))
    ? String(kind) : 'provider_error';
  const tagging = stage === 'tagging';
  return new StageError({ ...receipt(tagging ? 'openai_decisions' : 'codex_astra', start, tagging ? decisionsModel : astraModel()),
    stage, status: 'model_failed', errorClass });
}

export function invalidResponse(): never {
  throw Object.assign(new Error('Invalid structured model response'), { errorClass: 'invalid_response' });
}

export class EngineCounts {
  readonly stages: Record<Stage, Record<string, number>> = { tagging: {}, planning: {}, seller_rules: {}, lesson: {} };
  fallbacks = 0;
  failures = 0;
  add(stage: Stage, engine: EngineReceipt | ModelFailure) {
    const key = 'status' in engine ? 'model_failed' : engine.by;
    const counts = this.stages[stage];
    counts[key] = (counts[key] ?? 0) + 1;
    if (key === 'model_failed') this.failures++;
    else if (['keywords','catalog','metrics'].includes(key) || key.endsWith('_after_error')) this.fallbacks++;
  }
}
