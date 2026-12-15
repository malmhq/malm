import { join } from 'node:path';
import type { PlanAuth } from '@malm/eval-contracts';
import { stagePlanLogin } from '../../executions/controller/plan-login.ts';
import type { AnalysisJob } from './job.ts';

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

/** A controller-local analyst of the plan kind mounts the plan login; a provider analyst uploads it. */
export const localAnalystPlanLogin = (job: AnalysisJob, plan: PlanAuth | null) =>
  plan
    ? stagePlanLogin({
        plan,
        executionId: job.row.execution_id,
        directory: join(job.root, 'plan-login'),
      })
    : undefined;
