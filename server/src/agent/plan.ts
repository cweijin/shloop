import type { Message, Patch, Product, Proposal, Rules, StoreView, Trigger } from '../contracts/index.js';
import type { Attempt } from './agent-memory.js';
import { astraModel, invalidResponse, modeOf, modelError, receipt, type EngineReceipt } from './engines.js';
import { collectEvidence, diagnoseFromTemplate, type BuyerDiagnosis } from './logic/diagnose.js';
import { rankedBuyerFacets } from './logic/grounding.js';
import { groundedCandidates, proposeFromTemplate } from './logic/propose.js';
import type { AgentModel } from './logic/tagger.js';
import { groundedPlannerPrompt, groundedPlannerSchema } from './prompts/planning.js';

interface PlanAnswer {
  index: number; rootCause: string; hypothesis: string;
  facts: { key: string; messageIds: string[] }[];
}
interface Plan { diagnosis: BuyerDiagnosis; proposal?: Proposal; engine: EngineReceipt }

export async function plan(model: AgentModel, trigger: Trigger, buyers: Message[], page: Product | undefined,
  samples: Message[], related: Message[], view: StoreView, rules: Rules, history: Attempt[]): Promise<Plan> {
  const start = performance.now();
  const previous = history.map(row => row.proposal.patches);
  const attempt = history.length + 1;
  const mode = modeOf(model);
  let offline = 'catalog';
  if (mode === 'required' || (mode !== 'off' && model.enabled)) {
    try {
      if (mode === 'required' && !model.agentRoutes) throw Object.assign(new Error('Hosted route unavailable'), { errorClass: 'unavailable' });
      const evidence = collectEvidence(trigger, buyers, page, samples, related);
      const description = trigger.topic === 'product_description_misleading';
      const diagnosis: BuyerDiagnosis = { id: 'diagnosis_' + trigger.id, triggerId: trigger.id, rootCause: '', evidence, facets: [] };
      const keys = Object.keys(page?.facts ?? {}).filter(key => key !== 'sku' && !!page?.facts[key]?.trim());
      const buyerIds = new Set(evidence.filter(e => e.source === 'buyer').map(e => e.messageId));
      let candidates: Patch[][] = description ? [] : groundedCandidates(diagnosis, trigger, view, rules, previous);
      const validate = (v: PlanAnswer) => {
        if (!v || typeof v.rootCause !== 'string' || !v.rootCause.trim() || typeof v.hypothesis !== 'string' || !v.hypothesis.trim() ||
            !Number.isInteger(v.index) || v.index < 0 || (description && v.index !== 0) || !Array.isArray(v.facts) ||
            (!description && (v.index >= Math.max(1, candidates.length) || v.facts.length))) invalidResponse();
        const selected = new Set<string>();
        for (const f of v.facts) {
          if (!f || !keys.includes(f.key) || selected.has(f.key) || !Array.isArray(f.messageIds) || !f.messageIds.length ||
              f.messageIds.some(id => !buyerIds.has(id))) invalidResponse();
          selected.add(f.key);
        }
        if (!description && candidates[v.index]?.every(p => p.type === 'add_faq') && candidates[0].some(p => p.type !== 'add_faq')) invalidResponse();
      };
      const answer = await model.json<PlanAnswer>(groundedPlannerPrompt, JSON.stringify({ topic: trigger.topic, evidence,
        page, candidates, rules, previous: history.slice(-8).map(row => ({ hypothesis: row.proposal.hypothesis,
          evaluations: row.evaluations, verdict: row.verdict, lesson: row.lesson })) }),
        model.agentRoutes ? { route: 'codex', schema: groundedPlannerSchema, validate } : undefined);
      validate(answer);
      if (description && page) {
        for (const e of evidence) e.factKeys = answer.facts.filter(f => f.messageIds.includes(e.messageId)).map(f => f.key);
        candidates = groundedCandidates(diagnosis, trigger, view, rules, previous);
      }
      diagnosis.facets = page ? rankedBuyerFacets(page, evidence) : [];
      const facets = diagnosis.facets.map(f => f.key + ' (' + f.buyers + ' distinct buyers)').join(', ');
      diagnosis.rootCause = answer.rootCause.trim().slice(0, 600) + (facets ? ' Buyer evidence: ' + facets + '.' : '');
      const patches = candidates[description ? 0 : answer.index];
      const proposal = patches ? { id: 'proposal_' + trigger.id + '_' + attempt, trigger, diagnosis, patches,
        hypothesis: answer.hypothesis.trim().slice(0, 700), attempt, createdAt: new Date().toISOString() } : undefined;
      return { diagnosis, proposal, engine: receipt(model.agentRoutes ? 'codex_astra' : 'model', start,
        model.agentRoutes ? astraModel() : process.env.LLM_MODEL ?? null) };
    } catch (err) {
      if (mode === 'required') throw modelError('planning', start, err);
      offline = 'catalog_after_error';
    }
  }
  const diagnosis = diagnoseFromTemplate(trigger, buyers, page, samples, related);
  const proposal = proposeFromTemplate(diagnosis, trigger, view, attempt, rules, previous);
  return { diagnosis, proposal: proposal.patches.length ? proposal : undefined, engine: receipt(offline, start) };
}
