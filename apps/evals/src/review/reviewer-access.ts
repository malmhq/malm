import { randomUUID } from 'node:crypto';
import { evalAgentCredentialEnv, type EvalConfig } from '@malm/eval-contracts';
import {
  modelCredentialNames,
  resolveEvaluationEnvironment,
  resolveEvaluationSecrets,
} from '../credentials.ts';
import { readPlanLoginSecrets } from '../execution/review/credentials.ts';
import type { selectSavedReviews } from '../grading/review/select-reviews.ts';

/** Model credentials plus the MCP interface key, when the interface has one. */
const credentialNames = (config: EvalConfig) => {
  const names = new Set(modelCredentialNames(config));
  const auth = config.interface.kind === 'mcp-http' ? config.interface.auth : undefined;
  if (auth) {
    names.add(auth.key_env);
  }
  return names;
};

const secretConfig = (config: EvalConfig) => {
  const names = credentialNames(config);
  const env: NonNullable<EvalConfig['env']> = {};
  for (const [name, reference] of Object.entries(config.env ?? {})) {
    if (names.has(name) || /(?:TOKEN|KEY|SECRET|PASSWORD|AUTH|CREDENTIAL)/iu.test(name)) {
      env[name] = reference;
    }
  }
  for (const name of names) {
    env[name] = config.env?.[name] ?? { kind: 'env', from_env: name };
  }
  return { env };
};

export const resolveReviewerCredential = (
  config: EvalConfig,
  reviewer: EvalConfig['agents']['trials'][number],
  environment: NodeJS.ProcessEnv,
) => {
  const name = evalAgentCredentialEnv(reviewer);
  // A plan reviewer has no key; its login is mounted, and this nonce only redacts its output.
  return name === undefined
    ? randomUUID()
    : resolveEvaluationEnvironment(config, [name], environment)[name];
};

export const reviewerSecrets = async (
  selection: Awaited<ReturnType<typeof selectSavedReviews>>,
  environment: NodeJS.ProcessEnv,
  planLogin?: string,
) => [
  ...(await resolveEvaluationSecrets(secretConfig(selection.config), environment)),
  ...(await resolveEvaluationSecrets(secretConfig(selection.record.config), environment)),
  ...(await readPlanLoginSecrets(planLogin)),
];
