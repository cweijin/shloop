import { setTimeout as delay } from 'node:timers/promises';
import { readOptions } from './simulation/options.js';
import { sendTraffic } from './simulation/runner.js';
import { ShopClient } from './simulation/shop-client.js';

try {
  const options = readOptions(process.argv.slice(2));
  const client = new ShopClient(options.api);
  const stop = new AbortController();
  process.once('SIGINT', () => stop.abort());
  process.once('SIGTERM', () => stop.abort());
  let seed = options.seed;
  do {
    const result = await sendTraffic(client, { ...options, seed }, () => stop.signal.aborted);
    console.log(JSON.stringify({ seed, ...result }));
    if (!options.forever || stop.signal.aborted) break;
    seed = seed === Number.MAX_SAFE_INTEGER ? Number.MIN_SAFE_INTEGER : seed + 1;
    await delay(options.every * 1000, undefined, { signal: stop.signal }).catch(error => {
      if (!stop.signal.aborted) throw error;
    });
  } while (!stop.signal.aborted);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
