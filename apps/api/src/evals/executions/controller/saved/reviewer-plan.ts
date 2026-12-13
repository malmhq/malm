import { trialForId } from '@malm/eval-contracts';
import { ControllerOperationError, reportControllerError } from '../diagnostics.ts';
import { controllerModelCredential } from '../model.ts';
import { readControllerSavedWork } from '../actions/saved.ts';
import { closeSavedTrial, type SavedTrialSite } from './context.ts';

type SavedAgent = NonNullable<SavedTrialSite['work']['review_agents'][number]>;

/** Only a Claude reviewer on a plan execution runs on the plan token. */
const usesPlan = (site: SavedTrialSite, agent: SavedAgent) =>
  site.work.plan_auth === true && agent.kind === 'claude';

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
      controller_epoch: run.scope.action_revision,
      trial_id: trial.trial_id,
      attempt: trial.attempt,
      purpose: 'judge',
    },
    agent,
    directory,
    existingOnly: trial.state !== 'queued',
    planAuth: usesPlan(site, agent),
  });
};

/** End a trial whose local reviewer can never run, so its execution can settle. */
const revokeUnplannableTrial = async (site: SavedTrialSite, error: unknown) => {
  const { run, trial } = site;
  await reportControllerError(run.config, error, { scope: run.scope });
  run.confirm(site.unit);
  const { cancelled } = await readControllerSavedWork(
    run.pool,
    run.scope,
    run.action.automatic_trial_id,
  );
  await closeSavedTrial(run, trial.trial_id, cancelled);
  return undefined;
};

/** The reviewer agent frozen at submission for this trial's coding agent. */
const frozenAgent = (site: SavedTrialSite) => {
  const { run, trial, work } = site;
  const selected = trialForId(run.scope.execution_id, work.config, trial.trial_id);
  // The reviewer was resolved once at submission; nothing here recomputes it.
  const agent = selected && work.review_agents[selected.coding_agent_index];
  if (run.reviewing && !agent) {
    throw new Error('Saved reviewer does not match the frozen trial.');
  }
  return agent;
};

/**
 * Resolve a reviewed trial's reviewer agent and model credential. Every reviewer is
 * a controller-local child now, so nothing plans a reviewer sandbox.
 */
export const planSavedReviewer = async (site: SavedTrialSite) => {
  const agent = frozenAgent(site);
  if (!site.run.reviewing || !agent) {
    return { agent, model: null, reviewer: null, local: false };
  }
  if (usesPlan(site, agent)) {
    return revokeUnplannableTrial(
      site,
      new ControllerOperationError(
        'SANDBOX_FEATURE_UNSUPPORTED',
        'A Claude plan review needs an API key; connect one and retry the review.',
      ),
    );
  }
  const model = await reviewerModel(site, agent);
  return { agent, model, reviewer: null, local: true };
};
