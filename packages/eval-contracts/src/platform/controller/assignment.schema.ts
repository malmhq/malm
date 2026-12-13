import { z } from 'zod';
import { mtestEvalConfigSchema } from '../../config/eval-config.schema.ts';
import { envName } from '../../config/eval-agent.schema.ts';
import { preparedEvalCandidateSchema } from '../../preparation/prepared-eval-candidate.schema.ts';
import { modelRouteForAgent } from '../model/route.ts';
import { runRecordSchema } from '../../execution/run-record.schema.ts';
import { trialRecordSchema } from '../../execution/trial-record.schema.ts';
import { taskEnforcementSchema } from '../task-admission/resources/profile.schema.ts';
import { kubernetesEnvironmentSchema } from './environment.schema.ts';
import { providerSandboxSettingsSchema } from './provider.schema.ts';
import { planAuthSchema, planLoginFileSchema } from '../plan.schema.ts';
import { sandboxIntentLabel } from './ownership.schema.ts';

export const trialModelCredentialSchema = z
  .object({
    trial_id: trialRecordSchema.shape.trial_id,
    attempt: z.number().int().positive(),
    credential_env: envName,
    base_url: z.url().refine((value) => {
      if (!URL.canParse(value)) {
        return false;
      }
      const url = new URL(value);
      return (
        ['http:', 'https:'].includes(url.protocol) &&
        !url.username &&
        !url.password &&
        !url.search &&
        !url.hash
      );
    }, 'Model forwarding requires an HTTP(S) URL without credentials, query or fragment.'),
  })
  .strict();
export type TrialModelCredential = z.infer<typeof trialModelCredentialSchema>;

type Assignment = z.infer<typeof assignmentShape>;
const assignmentShape = z
  .object({
    execution_id: runRecordSchema.shape.execution_id,
    directory: z.string().min(1),
    input_directory: z.string().min(1),
    mcp_forwarding_url: trialModelCredentialSchema.shape.base_url.optional(),
    config: mtestEvalConfigSchema,
    candidate: preparedEvalCandidateSchema,
    attempts: z.array(trialRecordSchema).min(1),
    model_credentials: z.array(trialModelCredentialSchema).min(1).optional(),
    task_enforcement: taskEnforcementSchema.optional(),
    kubernetes: kubernetesEnvironmentSchema.optional(),
    /** A Harbor sandbox provider: the controller drives it one attempt at a time. */
    provider: providerSandboxSettingsSchema.optional(),
    /**
     * A plan login the controller delivers into a local Docker sandbox: the
     * plan kind and the private host file the sandbox agent uploads.
     */
    plan_login: z.object({ plan: planAuthSchema, file: planLoginFileSchema }).strict().optional(),
    environment: z.record(z.string(), z.string()),
  })
  .strict();

const forwarderUnsupported = (work: Assignment) =>
  Boolean(
    work.mcp_forwarding_url &&
    work.task_enforcement &&
    work.candidate.kind === 'mcp-http' &&
    work.candidate.auth,
  );

const checkSandbox = (work: Assignment, context: z.RefinementCtx) => {
  if (work.kubernetes && work.provider) {
    context.addIssue({
      code: 'custom',
      path: ['provider'],
      message: 'An assignment runs in one sandbox: Kubernetes or a provider, never both.',
    });
  }
  if (work.provider && work.provider.labels[sandboxIntentLabel] === undefined) {
    context.addIssue({
      code: 'custom',
      path: ['provider', 'labels'],
      message: 'A provider assignment carries its sandbox intent label.',
    });
  }
  if (forwarderUnsupported(work)) {
    context.addIssue({
      code: 'custom',
      path: ['task_enforcement'],
      message: 'The bounded task profile does not support an additional MCP forwarder service.',
    });
  }
};

const bindingAgent = (work: Assignment, binding: z.infer<typeof trialModelCredentialSchema>) => {
  const trial = work.attempts.find(
    (candidate) => candidate.trial_id === binding.trial_id && candidate.attempt === binding.attempt,
  );
  return {
    trial,
    agent: trial && work.config.agents[trial.coding_agent_index],
  };
};

const bindingValue = (work: Assignment, binding: z.infer<typeof trialModelCredentialSchema>) =>
  Object.hasOwn(work.environment, binding.credential_env)
    ? work.environment[binding.credential_env]
    : undefined;

const bindingInvalid = (
  work: Assignment,
  binding: z.infer<typeof trialModelCredentialSchema>,
  seen: { names: Set<string>; values: Set<string>; pairs: Set<string> },
) => {
  const { trial, agent } = bindingAgent(work, binding);
  const value = bindingValue(work, binding);
  const pair = `${binding.trial_id}:${String(binding.attempt)}`;
  const invalid =
    !trial ||
    !agent ||
    !value?.trim() ||
    seen.names.has(binding.credential_env) ||
    seen.values.has(value) ||
    seen.pairs.has(pair);
  seen.names.add(binding.credential_env);
  if (value) {
    seen.values.add(value);
  }
  seen.pairs.add(pair);
  return { invalid, trial, agent };
};

const checkBindings = (work: Assignment, context: z.RefinementCtx) => {
  if (!work.model_credentials) {
    return;
  }
  const seen = { names: new Set<string>(), values: new Set<string>(), pairs: new Set<string>() };
  if (work.model_credentials.length !== work.attempts.length) {
    context.addIssue({
      code: 'custom',
      path: ['model_credentials'],
      message: 'Each selected trial attempt requires exactly one model credential binding.',
    });
  }
  for (const [index, binding] of work.model_credentials.entries()) {
    const { invalid, agent } = bindingInvalid(work, binding, seen);
    if (agent) {
      try {
        modelRouteForAgent(agent);
      } catch {
        context.addIssue({
          code: 'custom',
          path: ['model_credentials', index],
          message: 'Unsupported model route.',
        });
      }
    }
    if (invalid) {
      context.addIssue({
        code: 'custom',
        path: ['model_credentials', index],
        message:
          'Model bindings require unique references and nonce values for the exact selected API-key trial attempts.',
      });
    }
  }
};

export const assignedExecutionSchema = assignmentShape.superRefine((work, context) => {
  checkSandbox(work, context);
  checkBindings(work, context);
});
export type AssignedExecution = z.infer<typeof assignedExecutionSchema>;
export const assignedConcurrencySchema = z.number().int().min(1).max(8);
