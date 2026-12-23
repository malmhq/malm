import { once } from 'node:events';
import { createServer } from 'node:http';
import { expect, test } from 'vitest';
import { livePriceSource } from './live-prices.ts';

const read = async (list: object) => {
  const server = createServer((_request, response) => {
    response.end(JSON.stringify(list));
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  const prices = await livePriceSource(`http://127.0.0.1:${String(port)}/api.json`)();
  server.close();
  return prices;
};

const tier = (size: number) => ({ input: 2, output: 4, tier: { type: 'context', size } });

test('tiers, free models and DeepSeek', async () => {
  const prices = await read({
    'opencode-go': {
      models: {
        'one-tier': { cost: { input: 1, output: 2, tiers: [tier(1000)] } },
        'two-tiers': { cost: { input: 1, output: 2, tiers: [tier(1000), tier(2000)] } },
        'some-free': { cost: { input: 0, output: 0 } },
        'deepseek-v4.1-flash': { cost: { input: 0.15, output: 0.6 } },
      },
    },
  });

  expect(prices.get('opencode-go/one-tier')?.long_context).toMatchObject({
    above_input_tokens: 1000,
    input_usd_per_mtok: 2,
    cached_input_usd_per_mtok: null,
  });
  expect(prices.get('opencode-go/two-tiers')).toBeUndefined();
  expect(prices.get('opencode-go/some-free')).toMatchObject({
    input_usd_per_mtok: 0,
    cache_write_usd_per_mtok: 0,
  });
  expect(prices.get('opencode-go/deepseek-v4.1-flash')?.input_usd_per_mtok).toBe(0.3);
});
