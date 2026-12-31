import { z } from 'zod';
import { inputPathSchema } from '../platform/inputs.schema.ts';
import { text, evalSourceSchema } from './eval-source.schema.ts';
import {
  evalAgentSchema,
  envName,
  evalSecretReferenceSchema,
  plainEnvValueError,
  evalEnvValueSchema,
  evalInterfaceSchema,
  evalScenarioSchema,
} from './eval-requirements.ts';
import {
  mtestScenarioSchema,
  evalScenarioObservationReadSecretSchema,
} from './eval-mtest.schema.ts';
import { evalConfigIssues } from './eval-config-issues.schema.ts';

export * from './eval-source.schema.ts';
export * from './eval-requirements.ts';
export * from './eval-mtest.schema.ts';
export * from './eval-config-issues.schema.ts';

export const evaluationCompanySchema = z
  .object({
    id: text.describe(
      'Stable company identity across its products and evaluations. Example: acme.',
    ),
    name: text.describe('Official company name, not an evaluation title. Example: Acme, Inc.'),
    logo_url: z
      .url()
      .optional()
      .describe('Optional public company logo URL. Never include credentials or private URLs.'),
    product: z
      .object({
        id: text.describe(
          'Stable identity of the real product across evaluations and interfaces. Reuse an existing product ID; do not substitute an evaluation ID or append a version/interface suffix. Example: acme.',
        ),
        name: text.describe(
          'Official product name only, not the evaluation title, interface or version. Example: Acme Search, not Acme seven research workflows or Acme CLI.',
        ),
      })
      .strict(),
  })
  .strict()
  .describe('The product and company being evaluated. Shown in result artifacts.');

export const evaluationNameDescription = 'Human-readable evaluation name.';
export const evaluationNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(120)
  .describe(evaluationNameDescription);
export const evalEnvDescription =
  'Environment values for the evaluation. Use organization secret references for API keys; never store secret values here. Names that change how the sandbox runs are refused: those starting with `MALM_`, `DOCKER_`, `PYTHON`, `LD_`, `DYLD_`, `NPM_CONFIG_`, `PNPM_`, `NODE_`, `GIT_` or `SSL_CERT_`, and exactly `CURL_CA_BUNDLE`, `BASH_ENV`, `ENV`, `PATH`, `HOME`, `SHELL`, `CDPATH`, `ANTHROPIC_BASE_URL` or `OPENAI_BASE_URL`.';

/** Message shown when an authored file still carries a server-owned secret pin. */
export const authoringSecretPinError =
  'Remove id and version from secret references in eval.json; Malm keeps them in .malm/eval.lock.json.';
/** Message shown when an authored file still carries the server-assigned id. */
export const authoringEvaluationIdError =
  'Remove evaluation_id from eval.json; Malm keeps it in .malm/eval.lock.json.';
/**
 * Authored secret reference: `id` and `version` are server-owned pins that
 * `malm eval setup` records in `.malm/eval.lock.json`, so an authored file must
 * not carry them. The stored and request schemas keep them.
 */
export const authoringSecretReferenceSchema = z.strictObject({
  secret: evalSecretReferenceSchema.shape.secret,
  id: z.never({ error: authoringSecretPinError }).optional(),
  version: z.never({ error: authoringSecretPinError }).optional(),
});
/** Authored environment entry: pins are forbidden on secret references. */
export const evalAuthoringEnvValueSchema = z.union(
  [z.strictObject({ kind: z.literal('env'), from_env: envName }), authoringSecretReferenceSchema],
  {
    error: (issue) => (typeof issue.input === 'string' ? plainEnvValueError : undefined),
  },
);

/** One entry per harness, model and host; shared by the stored and authoring schemas. */
export const evalAgentPairRefinement = (
  agents: readonly { harness: string; model: string; host: string }[],
  context: z.RefinementCtx,
) => {
  const seen = new Set<string>();
  agents.forEach((entry, index) => {
    const key = JSON.stringify([entry.harness, entry.model, entry.host]);
    if (seen.has(key)) {
      context.addIssue({
        code: 'custom',
        path: [index],
        message: 'Duplicate agent. Keep one entry per harness, model and host.',
      });
    }
    seen.add(key);
  });
};

/** Who runs the trials, reviews them and analyzes the results, each with its own credential. */
export const evalAgentsSchema = z
  .strictObject({
    trials: z
      .array(evalAgentSchema)
      .min(1)
      .superRefine(evalAgentPairRefinement)
      .describe('The agents every scenario runs on. Each one is a separate set of trials.'),
    reviewer: evalAgentSchema
      .optional()
      .describe(
        'The agent, model and credential that review every trial. Leave it out to review each trial with its own agent, model and credential.',
      ),
    analyst: evalAgentSchema
      .optional()
      .describe(
        'The agent, model and credential that run the analysis. Leave it out to analyze with the chosen trial agent, model and credential.',
      ),
  })
  .describe(
    'Who runs the trials, reviews them and analyzes the results. Each agent names its own credential in auth.',
  );

const networkNotSupported =
  'settings.network is not supported: every sandbox has an open network and Malm cannot restrict it. Remove settings.network from eval.json.';

export const evalSettingsSchema = z
  .strictObject(
    {
      repetitions: z
        .number()
        .int()
        .positive()
        .default(1)
        .describe('Times each scenario runs for every agent. Each repetition is a separate trial.'),
      concurrency: z
        .number()
        .int()
        .positive()
        .default(1)
        .describe(
          'Maximum trials that may run at the same time. The server may apply a lower limit. Automatic reviews do not count: the server runs as many more at once per execution, at most 8.',
        ),
    },
    {
      error: (issue) =>
        issue.code === 'unrecognized_keys' && issue.keys.includes('network')
          ? networkNotSupported
          : undefined,
    },
  )
  .describe(
    'Trial execution settings. repetitions and concurrency default to 1. Every sandbox has an open network; settings.network is rejected.',
  );

const evalConfigBaseSchema = z
  .object({
    name: evaluationNameSchema,
    evaluation_id: text.describe(
      'Assigned by Malm at setup and recorded in .malm/eval.lock.json beside eval.json. Leave it out of eval.json.',
    ),
    company: evaluationCompanySchema,
    source: evalSourceSchema.optional(),
    setup: z
      .array(
        z.union([
          z.string().trim().min(1).max(4096),
          z.strictObject({
            script: inputPathSchema.describe(
              'Path relative to eval.json of a Bash script. Setup uploads it by itself.',
            ),
          }),
        ]),
      )
      .max(32)
      .optional()
      .describe(
        'Shell commands, or {"script": "setup/x.sh"} files beside eval.json, that install or configure the interface inside every trial sandbox, after Malm installs source and before the agent starts. Run as root with the trial secrets; a non-zero exit stops that trial as a setup failure. A script file runs with bash from a root-only copy of the uploaded inputs, so it can read the files beside it. Never put secret values here. Each command is at most 4096 characters.',
      ),
    environment: z
      .strictObject({ docker: z.boolean().optional() })
      .optional()
      .describe(
        'What every trial sandbox must offer besides the interface. docker: true installs Docker and starts its daemon before setup, and lets the agent run docker and docker compose without sudo, which gives the agent root inside the sandbox. E2B and SlashInfra sandboxes only. Off by default.',
      ),
    interface: evalInterfaceSchema,
    connection_check: z
      .strictObject({
        command: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/u),
        args: z.array(z.string().max(1024)).max(32).optional(),
      })
      .optional()
      .describe(
        'Explicit customer-authorized connection check in the prepared sandbox before paid model calls; may call external APIs. Never include secret values.',
      ),
    env: z.record(envName, evalEnvValueSchema).describe(evalEnvDescription).optional(),
    agents: evalAgentsSchema,
    settings: evalSettingsSchema.optional().default({ repetitions: 1, concurrency: 1 }),
    scenarios: z.array(evalScenarioSchema).min(1),
  })
  .strict();

export const evalConfigSchema = evalConfigBaseSchema.superRefine(evalConfigIssues);

/** Internal Malm MTEST evaluations add observations to the public configuration. */
export const mtestEvalConfigSchema = z
  .object({
    ...evalConfigBaseSchema.shape,
    scenarios: z.array(mtestScenarioSchema).min(1),
  })
  .strict()
  .superRefine(evalConfigIssues)
  .superRefine((config, context) => {
    const observedIssues = new Set<string>();
    config.scenarios.forEach((scenario, index) => {
      if (!scenario.observation) {
        return;
      }
      const observation = scenario.observation;
      const pairs = new Set<string>();
      observation.allocations.forEach((allocation, allocationIndex) => {
        const path = ['scenarios', index, 'observation', 'allocations', allocationIndex];
        if (allocation.agent_index >= config.agents.trials.length) {
          context.addIssue({
            code: 'custom',
            path: [...path, 'agent_index'],
            message: 'Set observation.allocations[].agent_index below agents.trials.length.',
          });
        }
        if (allocation.repetition > config.settings.repetitions) {
          context.addIssue({
            code: 'custom',
            path: [...path, 'repetition'],
            message: 'Set observation.allocations[].repetition to at most settings.repetitions.',
          });
        }
        const pair = String(allocation.agent_index) + ':' + String(allocation.repetition);
        if (pairs.has(pair)) {
          context.addIssue({
            code: 'custom',
            path: [...path, 'repetition'],
            message:
              'Duplicate MTEST allocation. Declare one allocation for each agent and repetition.',
          });
        }
        pairs.add(pair);
        if (observedIssues.has(allocation.issue_id)) {
          context.addIssue({
            code: 'custom',
            path: [...path, 'issue_id'],
            message: 'An MTEST issue can back only one observed trial.',
          });
        }
        observedIssues.add(allocation.issue_id);
      });
      config.agents.trials.forEach((_agent, agentIndex) => {
        for (let repetition = 1; repetition <= config.settings.repetitions; repetition += 1) {
          if (!pairs.has(String(agentIndex) + ':' + String(repetition))) {
            context.addIssue({
              code: 'custom',
              path: ['scenarios', index, 'observation', 'allocations'],
              message:
                'Declare exactly one MTEST issue for every agent and repetition this scenario runs.',
            });
          }
        }
      });
    });
  });

export type EvalConfig = z.infer<typeof mtestEvalConfigSchema>;
/** A configuration before Malm assigns `evaluation_id`; carries secret pins when read back. */
export const evalConfigDraftSchema = z
  .object({
    ...evalConfigBaseSchema.shape,
    scenarios: z.array(mtestScenarioSchema).min(1),
  })
  .strict()
  .omit({ evaluation_id: true })
  .superRefine(evalConfigIssues);
export type EvalConfigDraft = z.infer<typeof evalConfigDraftSchema>;
/** Observer secret references. They stay out of `env` so no pod or profile gate sees them. */
export const observationSecretReference = (config: {
  readonly scenarios: readonly object[];
}): z.infer<typeof evalScenarioObservationReadSecretSchema>[] =>
  config.scenarios.flatMap((scenario) => {
    if (!('observation' in scenario)) {
      return [];
    }
    const observation = scenario.observation;
    if (
      typeof observation !== 'object' ||
      observation === null ||
      !('read_secret' in observation)
    ) {
      return [];
    }
    return [evalScenarioObservationReadSecretSchema.parse(observation.read_secret)];
  });
