import { z } from 'zod';
import { modelProviderSchema } from '../platform/model/route.schema.ts';
import { evalAuthMethodSchema } from '../config/eval-agent.schema.ts';

// Trial details the results API works out once, so clients only format them.

const text = z.string().min(1);
const count = z.number().int().nonnegative().nullable();
const amount = z.number().nonnegative().nullable();
const verdictSchema = z.enum(['passed', 'failed', 'ungradable']);

/** Check text comes from untrusted evidence: redacted first, then cut to this length. */
export const TRIAL_CHECK_TEXT_MAX_CHARS = 2000;
const excerpt = text.max(TRIAL_CHECK_TEXT_MAX_CHARS);

export const trialCheckDetailsSchema = z
  .object({
    /** The command or tool call that was graded. */
    command: excerpt.optional(),
    evidence: z
      .object({
        text: z.string().max(TRIAL_CHECK_TEXT_MAX_CHARS),
        truncated: z.boolean(),
      })
      .strict()
      .optional(),
    /** Which matching attempt `command`, `evidence` and `assertions` belong to. */
    attempt: z
      .object({ number: z.number().int().positive(), total: z.number().int().positive() })
      .strict()
      .optional(),
    assertions: z.array(z.object({ description: excerpt, verdict: verdictSchema }).strict()),
    /** A `step_id` of the trial's trace; absent unless the step is certain. */
    trace_step_id: z.number().int().optional(),
    /** Failed checks only: repetitions of this scenario and agent, this one included, where it failed on this same command. */
    repetitions: z.array(z.number().int().positive()).optional(),
  })
  .strict();

export const trialCheckSchema = z
  .object({
    id: text,
    kind: z.enum(['requirement', 'expectation']),
    /** The requirement description or the expectation text. */
    description: z.string().nullable(),
    verdict: z.enum([...verdictSchema.options, 'pending']),
    explanation: z.string().nullable(),
    /** Absent for expectations, older runs and public copies. */
    details: trialCheckDetailsSchema.optional(),
  })
  .strict();

const rateFields = {
  input_usd_per_mtok: z.number().nonnegative(),
  cached_input_usd_per_mtok: amount,
  cache_write_usd_per_mtok: amount,
  cache_write_1h_usd_per_mtok: amount,
  output_usd_per_mtok: z.number().nonnegative(),
};

const priceSchema = z
  .object({
    model: text,
    ...rateFields,
    long_context: z
      .object({ above_input_tokens: z.number().int().nonnegative(), ...rateFields })
      .strict()
      .nullable(),
    source_url: z.url(),
    checked_on: z.iso.date(),
  })
  .strict();

/** Agent under test only. Null means unknown, never zero. The token counts do not overlap. */
export const trialFactsSchema = z
  .object({
    input_tokens: count,
    cached_tokens: count,
    cache_write_tokens: count,
    output_tokens: count,
    turns: count,
    actions: count,
    duration_ms: count,
    cost_usd: amount,
    /** One entry per model used; null whenever `cost_usd` is null. */
    price: z.array(priceSchema).nullable(),
  })
  .strict();

/** Same scenario, agent and model within one execution, over known values only. */
export const trialMediansSchema = z
  .object({ cost_usd: amount, turns: amount, actions: amount, duration_ms: amount })
  .strict();

export type TrialCheckDetails = z.infer<typeof trialCheckDetailsSchema>;

const delta = z.number().nullable();
/** The trial's value minus the median; null when either is unknown. */
export const trialMedianDeltasSchema = z
  .object({ cost_usd: delta, turns: delta, actions: delta, duration_ms: delta })
  .strict();

const countFields = {
  trials_passed: z.number().int().nonnegative(),
  trials_total: z.number().int().nonnegative(),
  status: z.enum(['passed', 'partial', 'failed', 'pending']),
};
export const trialCountsSchema = z.object(countFields).strict();
/** One scenario and agent cell of a run. */
export const trialCellSchema = z
  .object({
    scenario_id: text,
    coding_agent: z.enum(['codex', 'claude', 'opencode']),
    model: text,
    /** Absent in results written before eval.json named a host. */
    host: modelProviderSchema.optional(),
    auth_method: evalAuthMethodSchema,
    ...countFields,
  })
  .strict();

export type TrialCheck = z.infer<typeof trialCheckSchema>;
export type TrialFacts = z.infer<typeof trialFactsSchema>;
export type TrialMedians = z.infer<typeof trialMediansSchema>;
