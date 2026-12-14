import {
  evalAgentSchema,
  evalModelAgents,
  evalReviewerAgent,
  type EvalAgent,
  type EvalConfig,
} from '@malm/eval-contracts';
import type { ReviewSelectionOptions, ReviewerChoice } from './review-options.schema.ts';

const defaults = {
  codex: 'gpt-6.1-sol',
  claude: 'claude-opus-5-5',
  opencode: 'deepseek/deepseek-v4-pro',
};

/** OpenCode credentials for OpenAI or Anthropic also give the native client access. */
const reviewAccess = (configured: EvalAgent[]): EvalAgent[] => {
  const access = [...configured];
  for (const entry of configured) {
    if (entry.kind !== 'opencode') {
      continue;
    }
    const provider = entry.model.split('/')[0];
    const client = provider === 'openai' ? 'codex' : provider === 'anthropic' ? 'claude' : null;
    if (client && !configured.some((item) => item.kind === client)) {
      access.push(
        evalAgentSchema.parse({
          kind: client,
          model: entry.model.slice(entry.model.indexOf('/') + 1),
          auth: entry.auth,
        }),
      );
    }
  }
  return access;
};

const choice = (reviewer: EvalAgent, source: ReviewerChoice['source']): ReviewerChoice => ({
  reviewer,
  source,
  reasoning_effort: reviewer.kind === 'codex' && reviewer.model === defaults.codex ? 'high' : null,
});

const credential = (entries: EvalAgent[]) => {
  const distinct = new Map(entries.map((entry) => [JSON.stringify(entry.auth), entry]));
  if (distinct.size > 1) {
    throw new Error(
      'Multiple authentication bindings match this review provider. Select an unambiguous evaluation configuration.',
    );
  }
  return distinct.values().next().value;
};

const overrideModel = (selected: EvalAgent, options: ReviewSelectionOptions) =>
  options.model ??
  (selected.kind === 'opencode' && !selected.model.startsWith('deepseek/')
    ? selected.model
    : defaults[selected.kind]);

const explicitReviewer = (access: EvalAgent[], options: ReviewSelectionOptions): ReviewerChoice => {
  const candidates = access.filter((entry) =>
    options.codingAgent
      ? entry.kind === options.codingAgent
      : entry.model === options.model || defaults[entry.kind] === options.model,
  );
  const exact = candidates.filter((entry) => entry.model === options.model);
  const entries = exact.length ? exact : candidates;
  const clients = new Set(entries.map((entry) => entry.kind));
  const selected = credential(entries);
  if (!selected || clients.size !== 1) {
    throw new Error(
      'Select --coding-agent codex, claude or opencode with configured authentication. A model override does not require adding it to the task matrix.',
    );
  }
  const model = overrideModel(selected, options);
  if (selected.kind === 'opencode' && model.split('/')[0] !== selected.model.split('/')[0]) {
    throw new Error('An OpenCode review override must use the configured credential provider.');
  }
  return choice({ ...selected, model }, 'explicit');
};

/** The reviewer eval.json names, else the trial's own agent; an explicit review option overrides it. */
export const selectReviewers = (
  config: Pick<EvalConfig, 'agents' | 'reviewer' | 'analyst'>,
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
