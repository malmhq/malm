import { readFile } from 'node:fs/promises';
import { planLoginSecrets } from '@malm/contracts';
import type { EvalAgent } from '@malm/eval-contracts';
import { EvaluationError } from '../errors.ts';
import { reviewFailures } from './errors.ts';

const providerKeys = new Map([
  ['openai', 'OPENAI_API_KEY'],
  ['anthropic', 'ANTHROPIC_API_KEY'],
  ['deepseek', 'DEEPSEEK_API_KEY'],
]);

/** A plan reviewer sends no key: it reads its own login and the nonce only redacts its output. */
const planCredentials = (reviewer: EvalAgent, credential: string) => {
  if (reviewer.kind !== 'claude' && reviewer.kind !== 'codex') {
    throw new EvaluationError(reviewFailures.reviewerPlanLoginUnsupported);
  }
  return { environment: {}, secrets: [credential] };
};

/** Select one explicit API key; never import a host login or credential cache. */
export const acquireReviewCredentials = (reviewer: EvalAgent, credential: string, plan = false) => {
  if (!credential.trim()) {
    throw new EvaluationError(reviewFailures.reviewerApiKeyUnavailable);
  }
  if (plan) {
    return planCredentials(reviewer, credential);
  }
  const provider =
    reviewer.kind === 'opencode'
      ? reviewer.model.split('/')[0]
      : reviewer.kind === 'codex'
        ? 'openai'
        : 'anthropic';
  const key = providerKeys.get(provider ?? '');
  if (!key) {
    throw new EvaluationError(reviewFailures.opencodeCredentialsUnsupported);
  }
  return { environment: { [key]: credential }, secrets: [credential] };
};

/** A delivered plan login, whole and by credential field, so output can be redacted by value. */
export const readPlanLoginSecrets = async (planLogin: string | undefined) =>
  planLogin === undefined ? [] : planLoginSecrets(await readFile(planLogin, 'utf8'));
