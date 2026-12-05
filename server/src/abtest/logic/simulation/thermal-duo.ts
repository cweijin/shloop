import type { Product } from '../../../contracts/index.js';
import type { Persona } from './profile.js';

export interface ColourPreference { id: string; label: string }

export function drawSecondTopColour(landing: Product, catalog: Product[], persona: Persona, rand: () => number) {
  if (persona !== 'bundle_customiser' || (landing.id !== 'thermal_duo' && landing.facts.sku !== 'B01')) return;
  const tops = landing.bundle?.items.find(item => item.quantity === 2);
  const component = tops && catalog.find(p => p.id === tops.productId);
  const colours = component?.options.find(group => group.id === 'colour')?.values;
  if (!colours?.length) return;
  const { id, label } = colours[Math.floor(rand() * colours.length)];
  return { id, label };
}

export function secondTopSurcharge(bundle: Product, colour: ColourPreference): number | undefined {
  const selector = bundle.options.find(group => group.id === 'second_top_colour');
  // The winter catalog's standard Thermal Duo contains two charcoal tops.
  if (!selector) return colour.id === 'charcoal' ? 0 : undefined;
  return selector.values.find(value => value.id === colour.id)?.surcharge;
}
