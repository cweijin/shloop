import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';

// Buyer messages have already been sent with their original customer and enquiry IDs.
export async function importReplayTraffic(file, request, batchSize = 250) {
  const lines = createInterface({ input: createReadStream(file, { encoding: 'utf8' }), crlfDelay: Infinity });
  let chunk = [], total = 0;
  async function send() {
    const result = await request('/tracking/events', chunk);
    if (result.rejected.length || result.accepted.length !== chunk.length) {
      throw new Error('Tracking did not accept the full historical event batch');
    }
    total += result.accepted.length;
    chunk = [];
  }
  for await (const line of lines) {
    if (!line.trim()) continue;
    const { id, ...event } = JSON.parse(line);
    if (event.type === 'ask') continue;
    chunk.push(event);
    if (chunk.length === batchSize) await send();
  }
  if (chunk.length) await send();
  return total;
}
