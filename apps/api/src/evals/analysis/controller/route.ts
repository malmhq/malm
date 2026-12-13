import type { AnalysisJob } from './job.ts';
import { analysisChildDiskMiB } from './prepare.ts';

/** Which sandbox one analyst run uses: this controller's Docker, a placed pod, or recovery. */
export type AnalystRoute = 'local' | 'placed' | 'recovery';

export const analystRoute = (
  sandboxMode: AnalysisJob['sandboxMode'],
  reviewer: { launch_requested: boolean } | null,
): AnalystRoute =>
  reviewer?.launch_requested ? 'recovery' : sandboxMode === 'local' ? 'local' : 'placed';

/** A plan token is delivered to a Kubernetes analyst pod only; Docker and providers refuse it. */
export const analysisPlanRefused = (route: AnalystRoute, planAuth: boolean) =>
  planAuth && route === 'local';

/** The sealed child one analyst run takes: a local analyst, or a placed or recovering one. */
export const analystChildInput = (
  target: Pick<AnalysisJob, 'unit' | 'directory'>,
  run: {
    invocation: object;
    route: AnalystRoute;
    reviewer?: { name: string; node: string };
  },
) => {
  const base = {
    unit: target.unit,
    directory: target.directory,
    entry: 'controller-analysis.js' as const,
    invocation: run.invocation,
  };
  if (run.route === 'local') {
    return { ...base, local: true as const };
  }
  return {
    ...base,
    diskMiB: analysisChildDiskMiB,
    ...(run.reviewer ? { reviewer: run.reviewer } : {}),
  };
};
