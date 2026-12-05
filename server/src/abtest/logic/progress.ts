import type { Arm, ShopEvent } from '../../contracts/index.js';

// Map insertion order is the order sessions first finished in the event log.
function finishOrder(events: ShopEvent[]): Record<Arm, Map<string, number>> {
  const order: Record<Arm, Map<string, number>> = { A: new Map(), B: new Map() };
  events.forEach((event, index) => {
    if (event.arm && (event.type === 'buy' || event.type === 'leave')) {
      const arm = order[event.arm];
      if (!arm.has(event.sessionId)) arm.set(event.sessionId, index);
    }
  });
  return order;
}

export function finishedPerArm(events: ShopEvent[]): { A: number; B: number } {
  const order = finishOrder(events);
  return { A: order.A.size, B: order.B.size };
}

export function lookCohort(events: ShopEvent[], target: number): ShopEvent[] {
  const order = finishOrder(events);
  const a = [...order.A].slice(0, target), b = [...order.B].slice(0, target);
  if (a.length < target || b.length < target) return [];
  const selected = { A: new Map(a), B: new Map(b) };
  return events.filter((event, index) => {
    const finish = event.arm && selected[event.arm].get(event.sessionId);
    return finish != null && index <= finish;
  });
}
