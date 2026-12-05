import { isTestTraffic } from '@contracts/experiment';
import type { ShopEvent } from './types';

export type EventFilter = ShopEvent['type'] | 'All';
export type ShopperFilter = 'all' | 'real' | 'test';
export type EventSnapshot = ReturnType<EventHistory['append']>;
function counter() {
  return { sessions: new Set<string>(), counts: {} as Partial<Record<ShopEvent['type'], number>>, total: 0 };
}

export class EventHistory {
  private readonly events: ShopEvent[] = [];
  private readonly groups = { all: counter(), real: counter(), test: counter() };
  private table?: { filter: EventFilter; shopper: ShopperFilter; limit: number; end: number; rows: ShopEvent[] };

  append(arrivals: ShopEvent[]) {
    for (const event of arrivals) {
      this.events.push(event);
      for (const group of [this.groups.all, isTestTraffic(event) ? this.groups.test : this.groups.real]) {
        group.total++;
        group.sessions.add(event.sessionId);
        group.counts[event.type] = (group.counts[event.type] ?? 0) + 1;
      }
    }
    const snapshot = ({ sessions, counts, total }: ReturnType<typeof counter>) => ({ sessions: sessions.size, counts: { ...counts }, total });
    const groups = { all: snapshot(this.groups.all), real: snapshot(this.groups.real), test: snapshot(this.groups.test) };
    const end = this.events.length;
    return {
      history: this, cursor: this.events.at(-1)?.id, ...groups.all, groups,
      rows: (filter: EventFilter, limit: number, shopper: ShopperFilter = 'all') => this.rows(filter, shopper, limit, end),
    };
  }

  private rows(filter: EventFilter, shopper: ShopperFilter, limit: number, end: number) {
    const table = this.table;
    const previous = table && table.filter === filter && table.shopper === shopper && table.limit === limit && table.end <= end ? table : undefined;
    if (previous?.end === end) return previous.rows;
    const arrivals = this.events.slice(previous?.end ?? 0, end);
    const rows = arrivals.filter(event => (filter === 'All' || event.type === filter) &&
      (shopper === 'all' || isTestTraffic(event) === (shopper === 'test')))
      .reverse().concat(previous?.rows ?? []).sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, limit);
    this.table = { filter, shopper, limit, end, rows };
    return rows;
  }
}
