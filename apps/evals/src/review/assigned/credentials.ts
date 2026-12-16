import { InvariantError } from '@malm/contracts';
import type { AssignedReview } from './assignment.schema.ts';
import type { ReviewExecutionOptions } from '../review-run.schema.ts';
import {
  reviewModelBindingsSchema,
  forwardedReviewNonceSchema,
} from '../../execution/review/forwarding/model.schema.ts';

type Binding = ReturnType<typeof reviewModelBindingsSchema.parse>[number];
type Seen = { names: Set<string>; values: Set<string>; pairs: Set<string> };

const isDistinctAssignedAttempt = (
  work: AssignedReview,
  seen: Seen,
  { binding, nonce }: { binding: Binding; nonce: string },
) => {
  const pair = `${binding.trial_id}:${String(binding.attempt)}`;
  const assigned = work.trials.some(
    (trial) => trial.trial_id === binding.trial_id && trial.attempt === binding.attempt,
  );
  if (!assigned || !forwardedReviewNonceSchema.safeParse(nonce).success) {
    return false;
  }
  return (
    !seen.names.has(binding.credential_env) && !seen.values.has(nonce) && !seen.pairs.has(pair)
  );
};

/** Forwarded reviewer credentials are unique nonces for the exact assigned trial attempts. */
export const assignedReviewCredentials = (
  work: AssignedReview,
  options: ReviewExecutionOptions & { environment: NodeJS.ProcessEnv },
) => {
  if (!options.modelCredentials) {
    return undefined;
  }
  const bindings = reviewModelBindingsSchema.parse(options.modelCredentials);
  const seen: Seen = { names: new Set(), values: new Set(), pairs: new Set() };
  if (bindings.length !== work.trials.length) {
    throw new InvariantError('Each assigned review trial requires one forwarding binding.');
  }
  for (const binding of bindings) {
    const nonce = options.environment[binding.credential_env];
    if (!nonce || !isDistinctAssignedAttempt(work, seen, { binding, nonce })) {
      throw new InvariantError(
        'Reviewer forwarding bindings must belong to distinct assigned attempts.',
      );
    }
    seen.names.add(binding.credential_env);
    seen.values.add(nonce);
    seen.pairs.add(`${binding.trial_id}:${String(binding.attempt)}`);
  }
  return bindings;
};
