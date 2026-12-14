import { join } from 'node:path';
import { agentExecutionsOnPlan, trialForId } from '@malm/eval-contracts';
import { controllerModelCredential } from '../model.ts';
import { stagePlanLogin } from '../plan-login.ts';
import { requireProviderPlanSupport } from '../runtime/provider-runtime.ts';
import type { SavedTrialSite } from './context.ts';

type SavedAgent = SavedTrialSite['work']['config']['agents'][number];

/** Only a reviewer of the execution's plan kind runs on the plan login. */
const usesPlan = (site: SavedTrialSite, agent: SavedAgent) =>
  agentExecutionsOnPlan(site.work.plan, agent);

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
    plan: usesPlan(site, agent) ? site.work.plan : null,
  });
};

/** The reviewer is the trial's own coding agent: same kind, model and credential. */
const trialAgent = (site: SavedTrialSite) => {
  const { run, trial, work } = site;
  const selected = trialForId(run.scope.execution_id, work.config, trial.trial_id);
  const agent = selected && work.config.agents[selected.coding_agent_index];
  if (run.reviewing && !agent) {
    throw new Error('Saved reviewer does not match the frozen trial.');
  }
  return agent;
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
  /** The private login a controller-local plan reviewer mounts. */
  planLogin?: string;
};

/** A controller-local reviewer of the plan kind mounts the execution's login instead of an API key. */
const localPlanLogin = async (site: SavedTrialSite, agent: SavedAgent) =>
  usesPlan(site, agent) && site.work.plan
    ? await stagePlanLogin({
        plan: site.work.plan,
        executionId: site.run.scope.execution_id,
        directory: join(site.directory, 'plan-login'),
      })
    : undefined;

export const planSavedReviewer = async (
  site: SavedTrialSite,
): Promise<SavedReviewerPlan | undefined> => {
  const agent = trialAgent(site);
  if (!site.run.reviewing || !agent) {
    return { agent, model: null, reviewer: null, local: false };
  }
  // A provider's proxy owns the model credential, so a plan reviewer is refused before it starts.
  if (site.run.sandboxProvider) {
    requireProviderPlanSupport(
      site.run.sandboxProvider,
      usesPlan(site, agent) ? site.work.plan : null,
    );
  }
  const planLogin = await localPlanLogin(site, agent);
  const model = await reviewerModel(site, agent);
  return { agent, model, reviewer: null, local: true, ...(planLogin ? { planLogin } : {}) };
};
