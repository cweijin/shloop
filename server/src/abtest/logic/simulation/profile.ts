type Range = readonly [number, number];
interface Profile {
  weight: number; browse: Range; ask: Range; tolerate: Range; checkout: Range;
  budget: Range; markup: Range; bonus: Range; several: number; partial: Range;
}
const profiles = {
  window_shopper: { weight: 55, browse: [.05,.25], ask: [0,.02], tolerate: [0,.2], checkout: [.05,.15],
    budget: [.8,1.2], markup: [0,.1], bonus: [0,0], several: 0, partial: [1,1] },
  simple_buyer: { weight: 15, browse: [.6,.9], ask: [.05,.15], tolerate: [.6,.9], checkout: [.7,.9],
    budget: [1.2,2], markup: [.2,.5], bonus: [0,2], several: .1, partial: [1,1] },
  unsure_buyer: { weight: 15, browse: [.6,.9], ask: [.5,.7], tolerate: [.2,.4], checkout: [.6,.8],
    budget: [1.2,1.8], markup: [.1,.3], bonus: [1,3], several: .2, partial: [1,1] },
  budget_buyer: { weight: 8, browse: [.5,.8], ask: [.2,.4], tolerate: [.3,.6], checkout: [.6,.8],
    budget: [60,75], markup: [.1,.3], bonus: [1,4], several: .9, partial: [.4,.8] },
  bundle_customiser: { weight: 7, browse: [.7,.9], ask: [.5,.7], tolerate: [.1,.3], checkout: [.7,.9],
    budget: [1.3,1.8], markup: [.1,.4], bonus: [3,6], several: .5, partial: [.6,.9] },
} as const satisfies Record<string, Profile>;

export type Persona = keyof typeof profiles;
export type Mix = Partial<Record<Persona, number>>;
export const dealsMix: Mix = { window_shopper: 5, simple_buyer: 5, unsure_buyer: 5, budget_buyer: 70, bundle_customiser: 15 };
export function isPersona(key: string): key is Persona { return Object.hasOwn(profiles, key); }
export function drawProfile(rand: () => number, mix?: Mix) {
  const names = Object.keys(profiles) as Persona[];
  const weight = (name: Persona) => mix ? mix[name] ?? 0 : profiles[name].weight;
  let ticket = rand() * names.reduce((sum, name) => sum + weight(name), 0);
  for (const persona of names) {
    ticket -= weight(persona);
    if (ticket < 0) return { persona, ...profiles[persona] };
  }
  throw new Error('Shopper mix must have positive total weight');
}
export function draw([low, high]: Range, rand: () => number): number { return low + rand() * (high - low); }
