import { evalAgentPlan, evalReviewerAgent, trialForId } from '@malm/eval-contracts';
import { controllerModelCredential } from '../model.ts';
import { planLoginDirectory, stagePlanLogin } from '../plan-login.ts';
import type { SavedTrialSite } from './context.ts';
import { InvariantError } from '@malm/contracts';

type SavedAgent = SavedTrialSite['work']['config']['agents']['trials'][number];

/** The reviewed trial's claim; a user-started review has its own request, which opens nothing. */
export const savedTrialClaim = ({ run, trial }: SavedTrialSite) => ({
  execution_id: run.scope.execution_id,
  request_id: run.scope.request_id,
  trial_id: trial.trial_id,
  attempt: trial.attempt,
});

const reviewerModel = (site: SavedTrialSite, agent: SavedAgent) => {
  const { run, trial, directory } = site;
  return controllerModelCredential({
    config: run.runtime,
    pool: run.pool,
    owner: {
      org_id: run.scope.org_id,
      execution_id: run.scope.execution_id,
      request_id: run.scope.request_id,
      controller_id: run.scope.controller_id,
      trial_id: trial.trial_id,
      attempt: trial.attempt,
      purpose: 'judge',
    },
    agent,
    directory,
    existingOnly: trial.state !== 'queued',
  });
};

/** The reviewer block when eval.json names one, else the trial's own coding agent. */
const reviewerAgent = (site: SavedTrialSite) => {
  const { run, trial, work } = site;
  const selected = trialForId(run.scope.execution_id, work.config, trial.trial_id);
  const agent = selected && work.config.agents.trials[selected.coding_agent_index];
  if (run.reviewing && !agent) {
    throw new InvariantError('Saved reviewer does not match the frozen trial.');
  }
  return agent && evalReviewerAgent(work.config, agent);
};

/**
 * Resolve a reviewed trial's reviewer agent, model credential and reviewer plan; a graded trial
 * has none. Every reviewer runs as a controller-local child now, so no reviewer sandbox is
 * planned. Undefined once the trial is closed.
 */
export type SavedReviewerPlan = {
  agent: SavedAgent | null | undefined;
  model: Awaited<ReturnType<typeof reviewerModel>> | null;
  reviewer: null;
  local: boolean;
  /** The private login a controller-local plan reviewer mounts; a provider reviewer uploads it. */
  planLogin?: string;
};

/** A controller-local reviewer on a plan mounts the execution's login instead of an API key. */
const localPlanLogin = async (site: SavedTrialSite, agent: SavedAgent) => {
  const plan = evalAgentPlan(agent);
  return plan
    ? await stagePlanLogin({
        plan,
        pool: site.run.pool,
        keysFile: site.run.runtime.SECRET_KEYS_FILE,
        orgId: site.run.scope.org_id,
        running: { config: site.run.runtime, trial: savedTrialClaim(site) },
        directory: planLoginDirectory(site.directory),
      })
    : undefined;
};

export const planSavedReviewer = async (
  site: SavedTrialSite,
): Promise<SavedReviewerPlan | undefined> => {
  const agent = reviewerAgent(site);
  if (!site.run.reviewing || !agent) {
    return { agent, model: null, reviewer: null, local: false };
  }
  const planLogin = await localPlanLogin(site, agent);
  const model = await reviewerModel(site, agent);
  return { agent, model, reviewer: null, local: true, ...(planLogin ? { planLogin } : {}) };
};
