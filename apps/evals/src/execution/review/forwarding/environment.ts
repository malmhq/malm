import type { ReviewExecutionInput } from '../review-runtime.schema.ts';
import { modelRouteForAgent, type EvalAgent } from '@malm/eval-contracts';
import { forwardedReviewModelSchema, forwardedReviewNonceSchema } from './model.schema.ts';
import { InvariantError } from '@malm/contracts';

export const forwardedReviewerEnvironment = (reviewer: EvalAgent, base: string, nonce: string) => {
  modelRouteForAgent(reviewer);
  forwardedReviewModelSchema.parse({ base_url: base });
  forwardedReviewNonceSchema.parse(nonce);
  const environment: Record<string, string> = { MALM_MODEL_BASE_URL: base };
  if (reviewer.harness === 'claude') {
    environment['ANTHROPIC_BASE_URL'] = base;
  } else if (reviewer.harness === 'codex') {
    environment['OPENAI_BASE_URL'] = `${base}/v1`;
  } else {
    environment['OPENCODE_EXPERIMENTAL_OUTPUT_TOKEN_MAX'] = '4096';
  }
  return environment;
};

export const parseForwardedReviewer = (
  input: Pick<ReviewExecutionInput, 'forwardedModel' | 'reviewer' | 'credential'>,
) => {
  if (!input.forwardedModel) {
    return undefined;
  }
  if (!forwardedReviewNonceSchema.safeParse(input.credential).success) {
    throw new InvariantError('Forwarded review requires the assigned API-key nonce.');
  }
  modelRouteForAgent(input.reviewer);
  return forwardedReviewModelSchema.parse(input.forwardedModel);
};
