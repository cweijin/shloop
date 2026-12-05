export function environment(pack: string, state: string, hosted: boolean): NodeJS.ProcessEnv;

export function traffic(server: { origin: string }, env: NodeJS.ProcessEnv,
  options: { buyers: number; seed: number; twins?: boolean; aimed?: boolean; batch?: number }
): Promise<{ seed: number; visits: number; buys: number; asks: number; skippedEvents: number }>;
