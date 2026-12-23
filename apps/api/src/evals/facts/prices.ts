import type { TrialFacts } from '@malm/eval-contracts';

/** USD per million tokens of one model, as saved with the cost it produced. */
export type ModelPrice = NonNullable<TrialFacts['price']>[number];

/**
 * The fallback for `live-prices.ts`, used when the live list cannot be read or lacks a
 * model, and always for DeepSeek.
 * Public list prices in USD per million tokens, standard tier, keyed `provider/model`.
 * Add a model only from its maker's public pricing page. Leave it out when unsure:
 * its cost then stays unknown. DeepSeek is always priced at its peak rate, although
 * off-peak hours cost half of it.
 */
const anthropicPage = 'https://platform.claude.com/docs/en/about-claude/pricing';
const openaiPage = 'https://developers.openai.com/api/docs/pricing';
const zaiPage = 'https://docs.z.ai/guides/overview/pricing';
const deepseekPage = 'https://api-docs.deepseek.com/quick_start/pricing';
const checkedOn = '2026-12-23';

type Rates = [
  input: number,
  cached: number | null,
  write: number | null,
  write1h: number | null,
  output: number,
];

const rates = ([input, cached, write, write1h, output]: Rates) => ({
  input_usd_per_mtok: input,
  cached_input_usd_per_mtok: cached,
  cache_write_usd_per_mtok: write,
  cache_write_1h_usd_per_mtok: write1h,
  output_usd_per_mtok: output,
});

type Long = { above: number; rates: Rates };

const price = (
  source_url: string,
  model: string,
  { base, long }: { base: Rates; long?: Long | undefined },
): [string, ModelPrice] => [
  model,
  {
    model,
    ...rates(base),
    long_context: long ? { above_input_tokens: long.above, ...rates(long.rates) } : null,
    source_url,
    checked_on: checkedOn,
  },
];

const claude = (model: string, base: Rates, long?: Long) =>
  price(anthropicPage, `anthropic/${model}`, { base, long });
const openai = (model: string, base: Rates, long?: Rates) =>
  price(openaiPage, `openai/${model}`, {
    base,
    long: long ? { above: 272_000, rates: long } : undefined,
  });
/** Input, cached input and output; Z.ai lists no cache-write price. */
const zai = (model: string, [input, cached, output]: [number, number, number]) =>
  price(zaiPage, `opencode-go/${model}`, { base: [input, cached, null, null, output] });

/** Peak rates: cache miss, cache hit and output; DeepSeek lists no cache-write price. */
const deepseek = (model: string, [input, cached, output]: [number, number, number]) =>
  price(deepseekPage, model, { base: [input, cached, null, null, output] });
const deepseekFlash: [number, number, number] = [0.3, 0.006, 1.2];
const deepseekPro: [number, number, number] = [1.32, 0.044, 3.96];

export const modelPrices: ReadonlyMap<string, ModelPrice> = new Map([
  claude('claude-fable-5-2', [8, 0.2, 10, 16, 40]),
  claude('claude-opus-5-6', [4, 0.2, 5, 8, 20]),
  claude('claude-opus-5-5', [4, 0.2, 5, 8, 20]),
  claude('claude-opus-5', [5, 0.5, 6.25, 10, 25]),
  claude('claude-sonnet-5-6', [2, 0.1, 2.5, 4, 10]),
  claude('claude-sonnet-5-5', [2, 0.1, 2.5, 4, 10]),
  claude('claude-sonnet-5', [2, 0.2, 2.5, 4, 10]),
  claude('claude-sonnet-4-6', [3, 0.3, 3.75, 6, 15]),
  claude('claude-sonnet-4-5', [3, 0.3, 3.75, 6, 15]),
  claude('claude-sonnet-4', [3, 0.3, 3.75, 6, 15]),
  claude('claude-haiku-5-5', [0.1, 0.01, 0.125, 0.2, 0.5], {
    above: 100_000,
    rates: [0.5, 0.05, 0.625, 1, 2.5],
  }),
  claude('claude-haiku-4-5', [1, 0.1, 1.25, 2, 5]),
  openai('gpt-6.3-astra', [8, 0.4, 10, null, 40], [16, 0.8, 20, null, 60]),
  openai('gpt-6.2-astra', [8, 0.4, 10, null, 40], [16, 0.8, 20, null, 60]),
  openai('gpt-6.2-sol', [2, 0.1, 2.5, null, 10], [4, 0.2, 5, null, 15]),
  openai('gpt-6.1-sol', [2, 0.1, 2.5, null, 10], [4, 0.2, 5, null, 15]),
  openai('gpt-6.1-terra', [1, 0.05, 1.25, null, 5], [2, 0.1, 2.5, null, 7.5]),
  openai('gpt-6-astra', [10, 1, 12.5, null, 50], [20, 2, 25, null, 75]),
  openai('gpt-6-sol', [2, 0.2, 2.5, null, 10], [4, 0.4, 5, null, 15]),
  openai('gpt-6-luna', [0.1, 0.01, 0.125, null, 0.5], [0.2, 0.02, 0.25, null, 0.75]),
  openai('gpt-5.6-sol', [5, 0.5, 6.25, null, 30], [10, 1, 12.5, null, 45]),
  openai('gpt-5.6-terra', [2, 0.2, 2.5, null, 12], [4, 0.4, 5, null, 18]),
  openai('gpt-5.6-luna', [0.2, 0.02, 0.25, null, 1.2], [0.4, 0.04, 0.5, null, 1.8]),
  // Before GPT-5.6 a cache write has no charge of its own: it is billed as input.
  openai('gpt-5.5', [5, 0.5, 5, null, 30], [10, 1, 10, null, 45]),
  openai('gpt-5.4', [2.5, 0.25, 2.5, null, 15], [5, 0.5, 5, null, 22.5]),
  openai('gpt-5.4-mini', [0.75, 0.075, 0.75, null, 4.5]),
  openai('gpt-5.3-codex', [1.75, 0.175, 1.75, null, 14]),
  zai('glm-5.4', [1.4, 0.26, 4.4]),
  zai('glm-5.3', [1.4, 0.26, 4.4]),
  zai('glm-5.2', [1.4, 0.26, 4.4]),
  zai('glm-5.1', [1.4, 0.26, 4.4]),
  zai('glm-5', [1, 0.2, 3.2]),
  deepseek('deepseek/deepseek-flash', deepseekFlash),
  // Retired names the API still serves and bills as Flash.
  deepseek('deepseek/deepseek-v4-flash', deepseekFlash),
  deepseek('deepseek/deepseek-v4-flash-vision-exp', deepseekFlash),
  deepseek('deepseek/deepseek-v4-pro', deepseekPro),
  deepseek('opencode-go/deepseek-flash', deepseekFlash),
  deepseek('opencode-go/deepseek-v4.1-flash', deepseekFlash),
  deepseek('opencode-go/deepseek-v4-flash', deepseekFlash),
  deepseek('opencode-go/deepseek-v4-flash-vision-exp', deepseekFlash),
  deepseek('opencode-go/deepseek-v4-pro', deepseekPro),
]);
