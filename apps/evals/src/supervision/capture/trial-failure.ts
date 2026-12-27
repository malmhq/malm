import { parseJson, redactSecrets, tryParseJson } from '@malm/contracts';
import {
  evalAgentPlan,
  planDisplayName,
  planLoginRefused,
  planSignInRequiredCode,
  taskEvidenceHandoffSchema,
  type ControllerFailureCause,
  type EvalAuthMethod,
  type TrialRecord,
  type PlanAuth,
} from '@malm/eval-contracts';
import { harborEvidenceLayout } from '../../evidence/harbor/evidence-layout.ts';
import { killedAgentMessage } from '../../evidence/harbor/killed-agent.ts';
import { planSessionEnded, readPlanModelRejection } from '../../results/interruption/index.ts';
import { agentErrorEventSchema, harborExceptionSchema } from './trial-failure.schema.ts';

const maximumMessage = 448;
const next =
  'Inspect the retained task evidence for this trial, then retry the execution if its outcome is still needed.';
const authRejection =
  /(?:api_error_status"?\s*[:=]\s*|Failed to authenticate\. API Error: )(401|403)\b/u;
const authNext =
  'The provider refused the key or login. If the agent uses the Claude plan login, it may have expired: run malm ai-providers add claude-plan again. Otherwise set a valid model key with malm secrets add <provider> --use model. Retrying will not help.';
const creditExhaustion = /"?api_error_status"?\s*[:=]\s*402\b/u;
const creditNext =
  'Add credit to the provider account and run the execution again, or replace the model secret.';
const commandEcho = /^Command failed \(exit \d+\): /u;

/** Keep one bounded, control-free line so recorded driver text cannot forge a log line. */
const controlStripped = (value: string): string =>
  value
    .replaceAll(/\p{Cc}+/gu, ' ')
    .replaceAll(/\s+/gu, ' ')
    .trim();

/**
 * Harbor's command exception carries the command echo first, followed by its
 * retained stdout and stderr. The command is noise; the diagnostic is at the
 * tail. Drop only the echo line, then keep the tail of what remains.
 */
const diagnosticTail = (message: string): string => {
  const lines = message.split('\n');
  if (lines.length > 1 && commandEcho.test(lines[0] ?? '')) {
    lines.shift();
  }
  return controlStripped(lines.join('\n'));
};

const boundedDiagnostic = (message: string, redact: (value: string) => string): string => {
  const detail = diagnosticTail(redact(message));
  return detail.length > maximumMessage ? detail.slice(-maximumMessage) : detail;
};

type Redact = (value: string) => string;
type HarborException = ReturnType<typeof harborExceptionSchema.parse>;

/** Where Harbor tees each plan agent's whole output; the exception keeps only its two ends. */
const agentLogs: Record<PlanAuth, string> = {
  'claude-plan': 'claude-code.txt',
  'chatgpt-plan': 'codex.txt',
  'opencode-go-plan': 'opencode.txt',
};

// Codex logs a failed login renewal to stderr, outside its event stream.
const codexLogLine = /^\d{4}-\d\d-\d\dT[\d:.]+Z\s+ERROR codex_[\w:]+: Failed to refresh token\b/u;

/** The agent's own error lines: a product under test can print any text into the rest. */
const agentErrors = (output: string): string =>
  output
    .split('\n')
    .filter(
      (line) =>
        codexLogLine.test(line) || agentErrorEventSchema.safeParse(tryParseJson(line)).success,
    )
    .join('\n');

/** The plan whose login this agent output says was refused or could not renew. */
const refusedPlan = (authKind: EvalAuthMethod | undefined, log: string, executionId: string) => {
  const plan = authKind ? evalAgentPlan({ auth: { kind: authKind } }) : null;
  if (!plan) {
    return null;
  }
  const output = agentErrors(log);
  const ended = plan === 'chatgpt-plan' && planSessionEnded(output, executionId);
  return ended || planLoginRefused(plan, output) ? plan : null;
};

/** The reason first, then the raw agent error. */
const planSignInCause = (
  exception: HarborException,
  redact: Redact,
  {
    authKind,
    executionId,
    agentLog,
  }: {
    authKind: EvalAuthMethod | undefined;
    executionId: string;
    agentLog?: string | undefined;
  },
): ControllerFailureCause | undefined => {
  const output = redact(exception.exception_message ?? '');
  const plan = refusedPlan(authKind, agentLog ?? output, executionId);
  if (!plan) {
    return undefined;
  }
  const reason = `The ${planDisplayName(plan)} plan login needs a new sign-in.`;
  return {
    code: planSignInRequiredCode,
    message: `${reason} ${diagnosticTail(output).slice(-(maximumMessage - reason.length - 1))}`,
    next: `Run malm ai-providers add ${plan}, then rerun this trial. Retrying before that will not help.`,
  };
};

/** Claude reports a provider rejection only as a status inside its result stream. */
const authRejectionCause = (
  exception: HarborException,
  redact: Redact,
): ControllerFailureCause | undefined => {
  const rejected = authRejection.exec(redact(exception.exception_message ?? ''))?.[1];
  if (!rejected) {
    return undefined;
  }
  return {
    code: rejected === '401' ? 'MODEL_PROVIDER_AUTH_REJECTED' : 'MODEL_PROVIDER_PERMISSION_DENIED',
    message: `The model provider rejected the trial's credentials (HTTP ${rejected}).`,
    next: authNext,
  };
};

/**
 * A provider answers a no-credit error with 402, which Claude reports as a status in its result. Show the text from that status on, since stderr may follow it.
 */
const creditExhaustionCause = (
  exception: HarborException,
  redact: Redact,
): ControllerFailureCause | undefined => {
  const detail = controlStripped(redact(exception.exception_message ?? ''));
  const found = creditExhaustion.exec(detail);
  if (!found) {
    return undefined;
  }
  const prefix = 'The model provider account has no credit left: ';
  return {
    code: 'MODEL_PROVIDER_CREDIT_EXHAUSTED',
    message: `${prefix}${detail.slice(found.index, found.index + maximumMessage - prefix.length)}`,
    next: creditNext,
  };
};

/** A ChatGPT-plan Codex trial whose final turn names a model the plan lacks reports the plan error the local path reports. */
const modelRejectionCause = (
  exception: HarborException,
  redact: Redact,
  { authKind, executionId }: { authKind: EvalAuthMethod | undefined; executionId: string },
): ControllerFailureCause | undefined => {
  if (authKind !== 'chatgpt-plan') {
    return undefined;
  }
  const rejection = readPlanModelRejection(redact(exception.exception_message ?? ''), executionId);
  return rejection
    ? { code: rejection.code, message: rejection.message, next: rejection.hint }
    : undefined;
};

const setupExit = /setup\.sh exited with code (\d+)/u;
const setupExitHints: Record<string, string> = {
  '126':
    'the preparation script or a command it runs is not executable (permission denied). Make the file executable or run it through its interpreter.',
  '127':
    'a command in the preparation script was not found in the sandbox. Install it in the preparation script or use an image that has it.',
  '137':
    'the preparation script was killed, usually for running out of memory. Reduce its memory use or give the sandbox more.',
};

const setupExitCause = (text: string): ControllerFailureCause | undefined => {
  const hint = setupExitHints[setupExit.exec(text)?.[1] ?? ''];
  return hint
    ? {
        code: 'TRIAL_TASK_EXECUTION_FAILED',
        message: `Scenario setup failed: ${hint} ${text}`,
        next,
      }
    : undefined;
};

const taskExceptionCause = (exception: HarborException, redact: Redact): ControllerFailureCause => {
  const killed = killedAgentMessage(exception);
  if (killed) {
    return { code: 'TRIAL_TASK_EXECUTION_FAILED', message: killed, next };
  }
  const type = controlStripped(redact(exception.exception_type));
  const detail = boundedDiagnostic(exception.exception_message ?? '', redact);
  const prefix = type ? `${type}: ` : '';
  // Reserve the type so a long diagnostic never pushes it out of the bound.
  const available = Math.max(0, maximumMessage - prefix.length);
  const tail = detail.length > available ? detail.slice(-available) : detail;
  const hinted = setupExitCause(`${prefix}${tail}`);
  if (hinted) {
    return hinted;
  }
  return {
    code: 'TRIAL_TASK_EXECUTION_FAILED',
    message: `${prefix}${tail}`.trim() || type || 'The trial ended failed without a usable cause.',
    next,
  };
};

/**
 * The task handoff retains the exception that ended the task step. A task
 * exception names its type and message; a failure raised outside the task step
 * falls back to the trial's own reason.
 */
export const trialExecutionFailureCause = (input: {
  exception?: unknown;
  executionId: string;
  authKind: EvalAuthMethod | undefined;
  reason?: string | undefined;
  agentLog?: string | undefined;
  secrets?: readonly string[];
}): ControllerFailureCause => {
  const redact: Redact = (value) => redactSecrets(value, input.secrets ?? []);
  const exception = harborExceptionSchema.safeParse(input.exception);
  if (exception.success) {
    return (
      planSignInCause(exception.data, redact, input) ??
      authRejectionCause(exception.data, redact) ??
      creditExhaustionCause(exception.data, redact) ??
      modelRejectionCause(exception.data, redact, input) ??
      taskExceptionCause(exception.data, redact)
    );
  }
  const reason = boundedDiagnostic(input.reason ?? '', redact);
  return {
    code: 'TRIAL_EXECUTION_FAILED',
    message: reason || 'The trial ended failed without a retained task exception.',
    next,
  };
};

const readAgentLog = async (
  read: (path: string) => Promise<Buffer | null>,
  harbor: string,
  authKind: EvalAuthMethod | undefined,
) => {
  const plan = authKind ? evalAgentPlan({ auth: { kind: authKind } }) : null;
  if (!plan) {
    return undefined;
  }
  const log = await read(`${harbor}/${harborEvidenceLayout.taskAgentDirectory}/${agentLogs[plan]}`);
  return log?.toString('utf8');
};

/**
 * Read the cause from the recorded task handoff. An absent or unreadable
 * handoff still names the trial's own reason, so a failed attempt never keeps a
 * null cause.
 */
export const readTrialExecutionFailure = async ({
  read,
  trial,
  harbor,
  authKind,
  secrets = [],
}: {
  read: (path: string) => Promise<Buffer | null>;
  trial: TrialRecord;
  harbor: string;
  authKind: EvalAuthMethod | undefined;
  secrets?: readonly string[];
}): Promise<ControllerFailureCause | undefined> => {
  if (trial.status !== 'failed') {
    return undefined;
  }
  const agentLog = await readAgentLog(read, harbor, authKind);
  const body = await read(`${harbor}/steps/task/malm-outcome.json`);
  if (body) {
    try {
      const handoff = taskEvidenceHandoffSchema.safeParse(parseJson(body.toString('utf8')));
      if (handoff.success) {
        return trialExecutionFailureCause({
          exception: handoff.data.step_result['exception_info'],
          executionId: trial.execution_id,
          authKind,
          reason: trial.reason,
          agentLog,
          secrets,
        });
      }
    } catch {
      // The handoff is diagnostic evidence; an unreadable body still leaves the reason.
    }
  }
  return trialExecutionFailureCause({
    executionId: trial.execution_id,
    authKind,
    reason: trial.reason,
    secrets,
  });
};
