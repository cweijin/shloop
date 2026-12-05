export type ProductId = string;
export interface Store { id: string; name: string; city: string; currency: 'MYR' }
export interface Policy { id: string; title: string; text: string }
export interface FaqItem { id: string; q: string; a: string }
export interface OptionValue { id: string; label: string; surcharge: number }
export interface OptionGroup { id: string; label: string; required: boolean; values: OptionValue[] }
export interface BundleItem { productId: ProductId; quantity: number }
export interface Product {
  id: ProductId;
  name: string;
  category: string;
  price: number;
  description: string;
  options: OptionGroup[];
  faq: FaqItem[];
  facts: Record<string, string>;      // catalog facts the agent may quote: warmth, material, care, sizes…
  bundle?: { items: BundleItem[] };   // bundles only
}
export interface StoreView { versionId: string; store: Store; products: Product[]; policies: Policy[] }

export interface UpdateContent { field: 'name' | 'description'; value: string }
export interface AddBundle { id: ProductId; name: string; description: string; items: BundleItem[]; price: number }
export type Patch =
  | { id: string; type: 'update_content'; productId: ProductId; payload: UpdateContent }
  | { id: string; type: 'add_faq'; productId: ProductId; payload: FaqItem }
  | { id: string; type: 'add_option_group'; productId: ProductId; payload: OptionGroup }
  | { id: string; type: 'add_bundle'; productId: null; payload: AddBundle };
export type PatchType = Patch['type'];

export interface StoreVersion { id: string; parentId: string | null; createdAt: string; patches: Patch[]; reason: string }

export interface DecisionRule { alpha: number; buyersPerArm: number }
export interface Rules {
  priceFloor: Record<ProductId, number>;  // nothing sells below this
  maxBundleDiscountPct: number;           // bundle price ≥ sum of its items × (1 − pct/100)
  bannedClaims: string[];                 // a page may never contain these ("waterproof", "-30°C")
  needsApproval: PatchType[];             // wait for the merchant before A/B
  decision: DecisionRule;
  merchantNotes?: string;                 // free text the model checks against; it can only block
}
