import { expect, test } from 'vitest';
import { trialFacts } from './trial-facts.ts';

const run = ({ name, model }: { name: string; model: string }, metrics: object[], final: object) =>
  trialFacts(
    {
      agent: { name, model_name: model },
      steps: metrics.map((entry) => ({ source: 'agent', metrics: entry })),
      final_metrics: final,
    },
    {},
  );

const codex = { name: 'codex', model: 'gpt-5.6-sol' };

test('a request over the long-context threshold pays the higher rates, others do not', () => {
  const call = (prompt: number) => ({ prompt_tokens: prompt, completion_tokens: 1_000_000 });
  const facts = run(codex, [call(100_000), call(300_000)], {
    total_prompt_tokens: 400_000,
    total_completion_tokens: 2_000_000,
  });

  // 0.1*5 + 30, then 0.3*10 + 45.
  expect(facts.cost_usd).toBeCloseTo(78.5, 10);
});

test('a tiered model whose steps do not add up to the session has no cost', () => {
  const facts = run(codex, [{ prompt_tokens: 10, completion_tokens: 10 }], {
    total_prompt_tokens: 20,
    total_completion_tokens: 20,
  });

  expect([facts.input_tokens, facts.cost_usd]).toStrictEqual([20, null]);
});

test('OpenCode adds cache writes and reasoning that its totals leave out', () => {
  const facts = run(
    { name: 'opencode', model: 'anthropic/claude-sonnet-5-5' },
    [
      {
        prompt_tokens: 300,
        completion_tokens: 50,
        cached_tokens: 200,
        extra: { cache_write_tokens: 40, reasoning_tokens: 10 },
      },
    ],
    { total_prompt_tokens: 300, total_completion_tokens: 50, total_cached_tokens: 200 },
  );

  expect([
    facts.input_tokens,
    facts.cached_tokens,
    facts.cache_write_tokens,
    facts.output_tokens,
  ]).toStrictEqual([100, 200, 40, 60]);
  expect(facts.cost_usd).toBeCloseTo((100 * 2 + 200 * 0.1 + 40 * 2.5 + 60 * 10) / 1e6, 12);
});

test('one-hour cache writes beyond all cache writes are not charged', () => {
  const facts = run(
    { name: 'claude-code', model: 'claude-sonnet-5-6' },
    [
      {
        prompt_tokens: 10,
        completion_tokens: 0,
        extra: {
          cache_creation_input_tokens: null,
          cache_creation: { ephemeral_1h_input_tokens: 1_000_000 },
        },
      },
    ],
    { total_prompt_tokens: 10, total_completion_tokens: 0 },
  );

  expect(facts.cost_usd).toBeCloseTo((10 * 2) / 1e6, 12);
});

test.each([
  { model: 'deepseek/deepseek-v4-pro', usd: 100 * 1.32 + 200 * 0.044 + 60 * 3.96 },
  { model: 'opencode-go/deepseek-v4.1-flash', usd: 100 * 0.3 + 200 * 0.006 + 60 * 1.2 },
])('$model is priced at the peak rate', ({ model, usd }) => {
  const facts = run(
    { name: 'opencode', model },
    [{ prompt_tokens: 300, completion_tokens: 60, cached_tokens: 200 }],
    { total_prompt_tokens: 300, total_completion_tokens: 60, total_cached_tokens: 200 },
  );

  expect(facts.cost_usd).toBeCloseTo(usd / 1e6, 12);
});
