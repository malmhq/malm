import { join } from 'node:path';
import type { PlanAuth } from '@malm/eval-contracts';
import { stagePlanLogin } from '../../executions/controller/plan-login.ts';
import type { AnalysisJob } from './job.ts';
import { analysisChildDiskMiB } from './prepare.ts';

/** Which sandbox one analyst run uses: this controller's Docker, a placed pod, or recovery. */
export type AnalystRoute = 'local' | 'placed' | 'recovery';

export const analystRoute = (
  sandboxMode: AnalysisJob['sandboxMode'],
  reviewer: { launch_requested: boolean } | null,
): AnalystRoute =>
  reviewer?.launch_requested ? 'recovery' : sandboxMode === 'local' ? 'local' : 'placed';

/** The reviewer the analyst child reaches, for a placed run only. */
export const placedAnalystReviewer = (
  placement: { identity: { name: string; node_name: string } } | null | undefined,
  route: AnalystRoute,
) =>
  placement && route === 'placed'
    ? { reviewer: { name: placement.identity.name, node: placement.identity.node_name } }
    : {};

/** The host proof an analyst run records: this controller's Docker, or Kubernetes for a pod. */
export const analystProofMode = (route: AnalystRoute) =>
  route === 'local' ? ('local' as const) : ('kubernetes' as const);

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

/** Only a controller-local analyst of the plan kind mounts the plan login. */
export const localAnalystPlanLogin = (
  job: AnalysisJob,
  route: AnalystRoute,
  plan: PlanAuth | null,
) =>
  route === 'local' && plan
    ? stagePlanLogin({
        plan,
        executionId: job.row.execution_id,
        directory: join(job.root, 'plan-login'),
      })
    : undefined;

/** Refuse a replay of a local session that may already have run. */
export const localLaunchRefusal = (request: {
  route: AnalystRoute;
  recorded: unknown;
  launched: unknown;
}): Error | undefined => {
  const { route, recorded, launched } = request;
  if (recorded !== null) {
    return undefined;
  }
  if (route === 'local' && launched) {
    return new Error(
      'The local analyst may already have run; its output is uncertain and is not replayed.',
    );
  }
  return undefined;
};
