import type { ShopEvent } from './types';

export type EventFilter = ShopEvent['type'] | 'All';

export type EventSnapshot = ReturnType<EventHistory['append']>;

// Each result captures an append-only prefix so an in-flight refresh cannot change
// the counts or rows of a snapshot that React is still displaying.
export class EventHistory {
  private readonly events: ShopEvent[] = [];
  private readonly sessions = new Set<string>();
  private readonly counts: Partial<Record<ShopEvent['type'], number>> = {};
  private table?: { filter: EventFilter; limit: number; end: number; rows: ShopEvent[] };

  append(arrivals: ShopEvent[]) {
    for (const event of arrivals) {
      this.events.push(event);
      this.sessions.add(event.sessionId);
      this.counts[event.type] = (this.counts[event.type] ?? 0) + 1;
    }
    const total = this.events.length;
    return {
      history: this,
      cursor: this.events.at(-1)?.id,
      total,
      sessions: this.sessions.size,
      counts: { ...this.counts },
      rows: (filter: EventFilter, limit: number) => this.rows(filter, limit, total),
    };
  }

  private rows(filter: EventFilter, limit: number, end: number) {
    const table = this.table;
    const previous =
      table && table.filter === filter && table.limit === limit && table.end <= end ? table : undefined;
    if (previous?.end === end) return previous.rows;

    // Only changing the filter or asking for more rows needs another history scan.
    // On a poll the previous top rows and the new arrivals contain every candidate.
    const arrivals = this.events.slice(previous?.end ?? 0, end);
    const matching = filter === 'All' ? arrivals : arrivals.filter((event) => event.type === filter);
    const rows = matching
      .reverse()
      .concat(previous?.rows ?? [])
      .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
      .slice(0, limit);
    this.table = { filter, limit, end, rows };
    return rows;
  }
}
