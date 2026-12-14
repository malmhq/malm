import type { EvalAgent, PlanAuth } from '@malm/eval-contracts';
import { accountArguments } from '../../account.ts';
import type { Execution } from './execute-response.ts';
import type { Submission, Target, requestPreview } from './execute-request.ts';

// The caller reads the submission fields on either result, as the single return union allowed.
type PreviewOutput = Awaited<ReturnType<typeof requestPreview>> & {
  evaluation_id: string;
  organization_id: string;
  dry_run: boolean;
  plan?: PlanAuth;
  reviews?: string;
  analysis: { agent_index: 0; kind: EvalAgent['kind']; model: string } | null;
  next_action?: undefined;
  receipt_path?: undefined;
};

export const dryRunOutput = (
  { binding, id }: Target,
  preview: Awaited<ReturnType<typeof requestPreview>>,
  { plan, analyst }: { plan: PlanAuth | undefined; analyst: EvalAgent | undefined },
): PreviewOutput => {
  return {
    evaluation_id: id,
    organization_id: binding.organization_id,
    dry_run: true,
    ...preview,
    analysis: analyst ? { agent_index: 0, kind: analyst.kind, model: analyst.model } : null,
    ...(plan
      ? {
          plan,
          reviews:
            plan === 'claude-plan'
              ? 'AI reviews, and analysis of Claude Code agents, run on the Claude plan and count against its usage limits.'
              : 'AI reviews, and analysis of Codex agents, run on the ChatGPT plan and count against its usage limits.',
        }
      : {}),
  };
};

export const submittedOutput = (
  submission: Submission,
  execution: Execution,
  resumed: boolean,
) => ({
  execution,
  receipt_path: submission.receiptPath,
  resumed,
  next_action: {
    argv: [
      'malm',
      ...accountArguments(submission.account),
      'execution',
      'watch',
      '--evaluation',
      execution.evaluation_id,
      '--execution',
      execution.id,
      '--request',
      execution.work_request.request_id,
    ],
    cwd: process.cwd(),
  },
});
