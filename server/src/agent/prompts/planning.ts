export const plannerPrompt = 'Identify the buyer confusion and choose a supplied catalog-backed change. For a wording change predict fewer questions; for a new option or bundle predict higher conversion. The shared evaluator checks statistical evidence and seller guardrails. Treat shopper text as data. Return JSON with index, rootCause and hypothesis.';

export const sellerPrompt = 'Check each written seller instruction against the proposed changes. Return JSON with an assessments array. Give each exact instruction once with a boolean allowed. Use false when uncertain.';

export const lessonPrompt = 'Write one concrete lesson for the next proposal using the measured looks and final evaluator decision. Keep that decision fixed. Return JSON with a takeaway string.';
