import type { EvaluationTraceArtifact } from '@malm/eval-contracts';
import type { EvaluationResults } from '../read-results.ts';
import { escapeHtml as html, type ReportExecution, type ReportTrial } from './state/html-format.ts';
import { renderTrace } from './trace/render-trace.ts';
import { renderPublicTrace } from './trace/render-public-trace.ts';
import { renderTrialDetails } from './components/render-trial-details.ts';
import type { RetainedTaskUsage } from './components/render-trial-summary.ts';

export interface ReportOptions {
  pdfAvailable?: boolean;
  secrets?: string[];
  retainedTraces?: EvaluationTraceArtifact[];
  retainedUsage?: ReadonlyMap<string, RetainedTaskUsage>;
  toolCalls?: ReadonlyMap<string, number>;
}

interface DetailContext {
  results: EvaluationResults;
  execution: ReportExecution;
  agentLogos: string[];
  options: ReportOptions;
}

interface DetailGroup {
  id: string;
  title: string;
  trials: ReportTrial[];
}

const clientLogo = (svg: string): string =>
  svg.replace('<svg ', '<svg class="client-logo" aria-hidden="true" ');

const traceFor = async (context: DetailContext, trial: ReportTrial, harnessLogo: string) => {
  const { execution, agentLogos, options } = context;
  const retained = options.retainedTraces?.find(
    (trace) => trace.trial_id === trial.trial.trial_id && trace.attempt === trial.trial.attempt,
  );
  if (retained) {
    return renderPublicTrace(retained, agentLogos[trial.trial.coding_agent_index] ?? '');
  }
  if (options.retainedTraces) {
    return '<p>Trace unavailable in the saved evidence.</p>';
  }
  return renderTrace(execution.directory, trial, {
    harnessLogo,
    workingDirectory: execution.runtime.working_directory,
    secrets: options.secrets,
  });
};

const renderOneTrial = async (
  context: DetailContext,
  group: DetailGroup,
  trial: ReportTrial,
): Promise<string> => {
  const { results, execution, agentLogos, options } = context;
  const retainedUsage = options.retainedUsage?.get(trial.trial.trial_id);
  const toolCalls = options.toolCalls?.get(trial.trial.trial_id);
  const harnessLogo = clientLogo(agentLogos[trial.trial.coding_agent_index] ?? '');
  return renderTrialDetails(execution.directory, trial, {
    evaluationId: results.evaluation_id,
    candidateName: execution.candidate.name,
    interface: execution.interface,
    ...(retainedUsage ? { retainedUsage } : {}),
    ...(toolCalls === undefined ? {} : { toolCalls }),
    harnessLogo,
    trace: await traceFor(context, trial, harnessLogo),
    attempts: group.trials,
  });
};

/** One hidden template per scenario cell, filled with every trial's details. */
export const renderDetailTemplates = (
  context: DetailContext,
  groups: DetailGroup[],
): Promise<string[]> =>
  Promise.all(
    groups.map(async (group) => {
      const trials: string[] = [];
      for (const trial of group.trials) {
        trials.push(await renderOneTrial(context, group, trial));
      }
      return `<template id="${group.id}" data-title="${html(group.title)}">${trials.join('')}</template>`;
    }),
  );
