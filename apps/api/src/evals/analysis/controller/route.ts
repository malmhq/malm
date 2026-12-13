import type { AnalysisJob } from './job.ts';

/** A plan token is delivered only to a Kubernetes analyst pod; this controller's child refuses it. */
export const analysisPlanRefused = (planAuth: boolean) => planAuth;

/** The sealed child one analyst run takes: a controller-local analyst. */
export const analystChildInput = (
  target: Pick<AnalysisJob, 'unit' | 'directory'>,
  run: { invocation: object },
) => ({
  unit: target.unit,
  directory: target.directory,
  entry: 'controller-analysis.js' as const,
  invocation: run.invocation,
  local: true as const,
});
