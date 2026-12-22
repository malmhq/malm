import type { z } from 'zod';
import { modelPrices } from './prices.ts';
import { trajectorySchema, type metricsSchema } from './trajectory.schema.ts';
import type { TrialFacts } from '@malm/eval-contracts';
import type { ModelPrice } from './prices.ts';

type Trajectory = z.infer<typeof trajectorySchema>;
type Agent = Trajectory['agent']['name'];
type Usage = { input: number; cached: number; write: number; write1h: number; output: number };
type Call = Usage & { model: string | null };

/**
 * Each agent reports differently. Claude and Codex count cache writes inside the
 * prompt and reasoning inside the output. OpenCode counts neither, only per step.
 */
/** Where each agent reports the tokens it wrote to the cache. */
const cacheWriteField = {
  'claude-code': 'cache_creation_input_tokens',
  codex: 'cache_write_input_tokens',
  opencode: 'cache_write_tokens',
} as const;

const cacheWrites = (agent: Agent, extra: z.infer<typeof metricsSchema>['extra']) => {
  const write = extra?.[cacheWriteField[agent]] ?? 0;
  // The one-hour share of the writes, so never more than all of them.
  return { write, write1h: Math.min(write, extra?.cache_creation?.ephemeral_1h_input_tokens ?? 0) };
};

const usageOf = (agent: Agent, metrics: z.infer<typeof metricsSchema>): Usage => {
  const { write, write1h } = cacheWrites(agent, metrics.extra);
  const cached = metrics.cached_tokens ?? 0;
  const openCode = agent === 'opencode';
  return {
    input: Math.max(0, (metrics.prompt_tokens ?? 0) - cached - (openCode ? 0 : write)),
    cached,
    write,
    write1h,
    output:
      (metrics.completion_tokens ?? 0) + (openCode ? (metrics.extra?.reasoning_tokens ?? 0) : 0),
  };
};

const total = (calls: Usage[], key: keyof Usage) => calls.reduce((sum, call) => sum + call[key], 0);

const priceKey = (agent: Agent, model: string) => {
  if (agent === 'opencode') {
    return model;
  }
  const name = model.replace(/^(anthropic|openai)\//u, '');
  return agent === 'codex' ? `openai/${name}` : `anthropic/${name.replace(/-\d{8}$/u, '')}`;
};

/** The session totals; null when the agent reported no tokens at all. */
const sessionUsage = (trajectory: Trajectory, calls: Call[]): Usage | null => {
  const agent = trajectory.agent.name;
  const final = trajectory.final_metrics;
  if (final?.total_prompt_tokens == null || final.total_completion_tokens == null) {
    return null;
  }
  // Cache writes and OpenCode's reasoning are only reliable per step.
  const write = total(calls, 'write');
  const cached = final.total_cached_tokens ?? 0;
  const output = agent === 'opencode' ? total(calls, 'output') : final.total_completion_tokens;
  const input = Math.max(
    0,
    final.total_prompt_tokens - cached - (agent === 'opencode' ? 0 : write),
  );
  return input + cached + write + output === 0
    ? null
    : { input, cached, write, write1h: total(calls, 'write1h'), output };
};

/** USD for one request or one single-model session; null when a needed rate is unknown. */
const charge = (price: ModelPrice, usage: Usage) => {
  const long = price.long_context;
  const rates =
    long && usage.input + usage.cached + usage.write > long.above_input_tokens ? long : price;
  const parts = [
    [usage.input, rates.input_usd_per_mtok],
    [usage.cached, rates.cached_input_usd_per_mtok],
    [usage.write - usage.write1h, rates.cache_write_usd_per_mtok],
    [usage.write1h, rates.cache_write_1h_usd_per_mtok],
    [usage.output, rates.output_usd_per_mtok],
  ] as const;
  return parts.some(([count, rate]) => count > 0 && rate === null)
    ? null
    : parts.reduce((sum, [count, rate]) => sum + count * (rate ?? 0), 0) / 1_000_000;
};

const unknownCost = { cost_usd: null, price: null };

type Priced = { model: string | null; price: ModelPrice };

/** The price of every model used, or null when one of them has none. */
const pricesOf = (trajectory: Trajectory, calls: Call[]): Priced[] | null => {
  const { name, model_name: fallback } = trajectory.agent;
  const models = [...new Set(calls.length ? calls.map((call) => call.model) : [fallback ?? null])];
  const prices = models.flatMap((model) => {
    const price = model ? modelPrices.get(priceKey(name, model)) : undefined;
    return price ? [{ model, price }] : [];
  });
  return prices.length === models.length ? prices : null;
};

/**
 * Per request, so tiers and mixed models price correctly. Where the steps do not
 * add up to the session, only one model without tiers can be priced from totals.
 */
const chargesOf = (prices: Priced[], calls: Call[], session: Usage) => {
  const addsUp = (['input', 'cached', 'write', 'output'] as const).every(
    (key) => total(calls, key) === session[key],
  );
  if (addsUp) {
    return calls.map((call) => {
      const found = prices.find((entry) => entry.model === call.model);
      return found ? charge(found.price, call) : null;
    });
  }
  const [only, ...others] = prices;
  return only && !others.length && !only.price.long_context
    ? [charge(only.price, session)]
    : [null];
};

const costOf = (trajectory: Trajectory, calls: Call[], session: Usage) => {
  const prices = pricesOf(trajectory, calls);
  const charges = prices && chargesOf(prices, calls, session);
  if (!prices || !charges || charges.includes(null)) {
    return unknownCost;
  }
  return {
    cost_usd: charges.reduce<number>((sum, value) => sum + (value ?? 0), 0),
    price: [...new Map(prices.map(({ price }) => [price.model, price])).values()],
  };
};

const countsOf = (trajectory: Trajectory) => {
  const steps = trajectory.steps.filter((step) => step.source === 'agent');
  const agent = trajectory.agent.name;
  const calls = steps.flatMap((step): Call[] => {
    if (!step.metrics) {
      return [];
    }
    const usage = usageOf(agent, step.metrics);
    return usage.input + usage.cached + usage.write + usage.output
      ? [{ ...usage, model: step.model_name ?? trajectory.agent.model_name ?? null }]
      : [];
  });
  return {
    turns: steps.length,
    actions: steps.reduce((sum, step) => sum + (step.tool_calls?.length ?? 0), 0),
    calls,
  };
};

const durationOf = ({ started_at, finished_at }: TrialTimes) => {
  const duration =
    started_at && finished_at ? Date.parse(finished_at) - Date.parse(started_at) : -1;
  return duration >= 0 ? duration : null;
};

type TrialTimes = { started_at?: string | undefined; finished_at?: string | undefined };

/** `recorded` is the full task trajectory, or undefined when none was retained. */
export const trialFacts = (recorded: unknown, times: TrialTimes): TrialFacts => {
  const unknown: TrialFacts = {
    input_tokens: null,
    cached_tokens: null,
    cache_write_tokens: null,
    output_tokens: null,
    turns: null,
    actions: null,
    duration_ms: durationOf(times),
    ...unknownCost,
  };
  const trajectory = trajectorySchema.safeParse(recorded).data;
  if (!trajectory) {
    return unknown;
  }
  const { turns, actions, calls } = countsOf(trajectory);
  const session = sessionUsage(trajectory, calls);
  return {
    ...unknown,
    turns,
    actions,
    ...(session
      ? {
          input_tokens: session.input,
          cached_tokens: session.cached,
          cache_write_tokens: session.write,
          output_tokens: session.output,
          ...costOf(trajectory, calls, session),
        }
      : {}),
  };
};
