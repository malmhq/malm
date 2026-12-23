import type { z } from 'zod';
import { InvariantError, parseJson } from '@malm/contracts';
import { createHttpClient, readHttpBody } from '@malm/http-client';
import { controllerLogger } from '../../observability/logger.ts';
import { liveCostSchema, liveListSchema } from './live-prices.schema.ts';
import { modelPrices, type ModelPrice } from './prices.ts';

const listUrl = 'https://models.dev/api.json';
const timeoutMs = 5000;
/** The list was about 7 MB in December 2026. */
const maxBytes = 32 * 1024 ** 2;
const keptMs = 5 * 60_000;

/**
 * DeepSeek, also through OpenCode Go, doubles its price in peak hours. The list has
 * the off-peak rate only, and a trial's cost uses the peak rate, so ours stays.
 */
const peakPriced = /^(?:deepseek\/|opencode-go\/deepseek-)/u;

type Cost = z.infer<typeof liveCostSchema>;

const rates = (cost: Omit<Cost, 'tiers'>, free: boolean) => ({
  input_usd_per_mtok: cost.input,
  cached_input_usd_per_mtok: cost.cache_read ?? (free ? 0 : null),
  cache_write_usd_per_mtok: cost.cache_write ?? (free ? 0 : null),
  cache_write_1h_usd_per_mtok: free ? 0 : null,
  output_usd_per_mtok: cost.output,
});

/** Whether every rate the list does give equals ours, long-context ones included. */
const agrees = (listed: object, own: object): boolean => {
  const ours = new Map<string, unknown>(Object.entries(own));
  return Object.entries(listed).every(([key, value]: [string, unknown]) => {
    const our = ours.get(key);
    // A rate the list leaves out is not a difference; a tier only one side has is one.
    if (key !== 'long_context') {
      return value === null || value === our;
    }
    return value && our ? agrees(value, our) : value === our;
  });
};

/** The list leaves some rates out, such as one-hour cache writes: ours fill them. */
const withOurRates = (
  listed: Omit<ModelPrice, 'source_url' | 'checked_on'>,
  source: Pick<ModelPrice, 'source_url' | 'checked_on'>,
): ModelPrice => {
  const own = modelPrices.get(listed.model);
  return own && agrees(listed, own) ? { ...own, ...source } : { ...listed, ...source };
};

const longContext = (tier: NonNullable<Cost['tiers']>[number] | undefined, free: boolean) =>
  tier ? { above_input_tokens: tier.tier.size, ...rates(tier, free) } : null;

/** Undefined when the entry has no price that can be saved without guessing. */
const livePrice = (model: string, entry: unknown, checkedOn: string): ModelPrice | undefined => {
  const cost = liveCostSchema.safeParse(entry).data;
  if (!cost || (cost.context_over_200k !== undefined && !cost.tiers?.length)) {
    return undefined;
  }
  const free = model.endsWith('-free') && cost.input === 0 && cost.output === 0;
  const listed = {
    model,
    ...rates(cost, free),
    long_context: longContext(cost.tiers?.[0], free),
  };
  return withOurRates(listed, { source_url: listUrl, checked_on: checkedOn });
};

/** Our table, overridden by every price the live list has. */
const merged = (list: unknown): ReadonlyMap<string, ModelPrice> => {
  const checkedOn = new Date().toISOString().slice(0, 10);
  const prices = new Map(modelPrices);
  for (const [provider, { models }] of Object.entries(liveListSchema.parse(list))) {
    for (const [name, { cost }] of Object.entries(models)) {
      const model = `${provider}/${name}`;
      const price = peakPriced.test(model) ? undefined : livePrice(model, cost, checkedOn);
      if (price) {
        prices.set(model, price);
      }
    }
  }
  return prices;
};

const download = async (url: URL) => {
  try {
    const response = await createHttpClient(url.origin)(url.pathname, {
      headers: { accept: 'application/json', 'user-agent': 'malm' },
      timeoutMs,
    });
    if (response.status !== 200) {
      response.body.destroy();
      throw new InvariantError('The price list did not answer 200.');
    }
    return merged(parseJson((await readHttpBody(response.body, maxBytes)).toString('utf8')));
  } catch {
    controllerLogger.warn({ event: 'controller_live_prices_unavailable' });
    return modelPrices;
  }
};

/**
 * The current prices, shared by every trial for a few minutes and held in memory only.
 * Never throws: without the live list it answers with our table.
 */
export const livePriceSource = (url = listUrl) => {
  let held: { until: number; prices: ReturnType<typeof download> } | undefined;
  return () => {
    if (!held || Date.now() >= held.until) {
      held = { until: Date.now() + keptMs, prices: download(new URL(url)) };
    }
    return held.prices;
  };
};

export const currentPrices = livePriceSource();
