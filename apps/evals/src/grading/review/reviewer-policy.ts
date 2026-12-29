import { EvaluationError } from '../../execution/errors.ts';
import { gradingErrors } from '../errors.ts';
import {
  evalAgentSchema,
  evalModelAgents,
  evalReviewerAgent,
  type EvalAgent,
  type EvalConfig,
} from '@malm/eval-contracts';
import type { ReviewSelectionOptions, ReviewerChoice } from './review-options.schema.ts';

const defaults = {
  codex: 'openai/gpt-6.1-sol',
  claude: 'anthropic/claude-opus-5-5',
  opencode: 'deepseek/deepseek-v4-pro',
};

const nativeClients = new Map<unknown, 'codex' | 'claude'>([
  ['openai', 'codex'],
  ['anthropic', 'claude'],
]);

/** OpenCode credentials for OpenAI or Anthropic also give the native client access. */
const reviewAccess = (configured: EvalAgent[]): EvalAgent[] => {
  const access = [...configured];
  for (const entry of configured) {
    if (entry.harness !== 'opencode') {
      continue;
    }
    const client = nativeClients.get(entry.host);
    if (client && !configured.some((item) => item.harness === client)) {
      access.push(evalAgentSchema.parse({ harness: client, model: entry.model, auth: entry.auth }));
    }
  }
  return access;
};

const choice = (reviewer: EvalAgent, source: ReviewerChoice['source']): ReviewerChoice => ({
  reviewer,
  source,
  reasoning_effort:
    reviewer.harness === 'codex' && reviewer.model === defaults.codex ? 'high' : null,
});

const credential = (entries: EvalAgent[]) => {
  const distinct = new Map(entries.map((entry) => [JSON.stringify(entry.auth), entry]));
  if (distinct.size > 1) {
    throw new EvaluationError(gradingErrors.reviewProviderAmbiguous());
  }
  return distinct.values().next().value;
};

const overrideModel = (selected: EvalAgent, options: ReviewSelectionOptions) =>
  options.model ??
  (selected.harness === 'opencode' && selected.host !== 'deepseek'
    ? selected.model
    : defaults[selected.harness]);

const explicitReviewer = (access: EvalAgent[], options: ReviewSelectionOptions): ReviewerChoice => {
  const candidates = access.filter((entry) =>
    options.codingAgent
      ? entry.harness === options.codingAgent
      : entry.model === options.model || defaults[entry.harness] === options.model,
  );
  const exact = candidates.filter((entry) => entry.model === options.model);
  const entries = exact.length ? exact : candidates;
  const clients = new Set(entries.map((entry) => entry.harness));
  const selected = credential(entries);
  if (!selected || clients.size !== 1) {
    throw new EvaluationError(gradingErrors.reviewerAgentRequired());
  }
  const model = overrideModel(selected, options);
  // OpenCode Go serves several labs; a lab's own API serves only its models.
  if (
    selected.harness === 'opencode' &&
    selected.host !== 'opencode-go' &&
    !model.startsWith(`${selected.host}/`)
  ) {
    throw new EvaluationError(gradingErrors.opencodeOverrideProvider());
  }
  return choice({ ...selected, model }, 'explicit');
};

/** The reviewer eval.json names, else the trial's own agent; an explicit review option overrides it. */
export const selectReviewers = (
  config: Pick<EvalConfig, 'agents'>,
  task: EvalAgent,
  options: ReviewSelectionOptions,
): ReviewerChoice[] => {
  if (options.codingAgent || options.model) {
    return [explicitReviewer(reviewAccess(evalModelAgents(config)), options)];
  }
  // eval.json names the reviewer, or the trial's own agent reviews: nothing else is chosen.
  return [choice(evalReviewerAgent(config, task), 'task-model')];
};

export const reviewConcurrency = (choices: ReviewerChoice[][], configured: number) =>
  Math.min(configured, choices.length);
