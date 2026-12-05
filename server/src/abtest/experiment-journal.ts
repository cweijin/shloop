import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync, truncateSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import type { Arm, DecisionRule, Experiment, StoreView } from '../contracts/index.js';
import { Assignments, type AssignedBuyer } from './assignments.js';

export interface LiveTest {
  experiment: Experiment;
  targets: string[];
  rule: DecisionRule;
  views?: Record<Arm, StoreView>;
}

type Entry =
  | { type: 'test'; test: LiveTest }
  | { type: 'assigned'; buyers: AssignedBuyer[] }
  | { type: 'delivered'; id: string };

/** State transitions and their pending notifications share the same durable record. */
export class ExperimentJournal {
  readonly tests = new Map<string, LiveTest>();
  readonly assignments = new Assignments();
  readonly pending = new Set<string>();
  private readonly file: string;

  constructor(storeId: string) {
    const dir = process.env.SHLOOP_STATE_DIR ?? resolve(import.meta.dirname, '../../../state');
    const pack = process.env.SHLOOP_PACK || 'winter';
    this.file = resolve(dir, 'abtest', encodeURIComponent(storeId), encodeURIComponent(pack) + '.jsonl');
    if (!existsSync(this.file)) return;
    const data = readFileSync(this.file);
    const end = data.lastIndexOf(10) + 1;
    if (end < data.length) truncateSync(this.file, end);
    for (const line of data.subarray(0, end).toString('utf8').split('\n')) {
      if (!line) continue;
      const entry: Entry = JSON.parse(line);
      if (entry.type === 'assigned') {
        for (const buyer of entry.buyers) this.assignments.restore(buyer);
      } else if (entry.type === 'delivered') {
        this.pending.delete(entry.id);
      } else {
        this.applyTest(entry.test);
      }
    }
  }

  private append(entry: Entry) {
    const line = JSON.stringify(entry) + '\n';
    mkdirSync(dirname(this.file), { recursive: true });
    const offset = statSync(this.file, { throwIfNoEntry: false })?.size ?? 0;
    try {
      appendFileSync(this.file, line, { flush: true, mode: 0o600 });
    } catch (error) {
      if (existsSync(this.file)) truncateSync(this.file, offset);
      throw error;
    }
  }

  private applyTest(test: LiveTest) {
    const { id, finishedAt } = test.experiment;
    this.tests.set(id, test);
    if (finishedAt) {
      if (test.experiment.decision) this.pending.add(id);
      else this.pending.delete(id);
      this.assignments.release(id);
    }
  }

  save(test: LiveTest) {
    this.append({ type: 'test', test });
    this.applyTest(test);
  }

  assigned(buyers: AssignedBuyer[]) {
    this.append({ type: 'assigned', buyers });
  }

  delivered(id: string) {
    this.append({ type: 'delivered', id });
    this.pending.delete(id);
  }
}
