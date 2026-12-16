import { lstat, mkdir, readdir, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { ApiError, InvariantError, redactSecrets, sha256 } from '@malm/contracts';
import { controllerFailureCauseSchema } from '@malm/eval-contracts';
import type { ControllerScope, controllerActionClaimSchema } from '@malm/eval-contracts';
import type { z } from 'zod';
import type { ExecutionControllerConfig } from './config.schema.ts';
import {
  controllerErrorCodeSchema,
  controllerErrorMessageSchema,
} from './launch-failure.schema.ts';
import { saveControllerFact } from './state.ts';

// Operational diagnostics only: 32 receipts / 4 MiB. Native evidence is never rotated.
const recent = new Map<string, { id: string; first: string; last: string; count: number }>();
let pending = Promise.resolve();

const recentDiagnostics = async (directory: string) => {
  const files: { path: string; bytes: number; time: number }[] = [];
  for (const name of await readdir(directory)) {
    if (!/^controller-[0-9a-f-]{36}\.json(?:\.[0-9a-f-]{36}\.pending)?$/u.test(name)) {
      continue;
    }
    const path = join(directory, name);
    const info = await lstat(path);
    if (info.isFile()) {
      files.push({ path, bytes: info.size, time: info.mtimeMs });
    }
  }
  return files.sort((a, b) => a.time - b.time);
};

/** Prune before writing so an already full directory can recover. */
const pruneDiagnostics = async (
  directory: string,
  files: { path: string; bytes: number; time: number }[],
  required: number,
) => {
  let bytes = files.reduce((sum, file) => sum + file.bytes, 0);
  while (files.length >= 32 || bytes + required > 4 * 1024 ** 2) {
    const oldest = files.shift();
    if (!oldest) {
      return;
    }
    await unlink(oldest.path);
    bytes -= oldest.bytes;
    for (const [key, receipt] of recent) {
      if (oldest.path === join(directory, 'controller-' + receipt.id + '.json')) {
        recent.delete(key);
      }
    }
  }
};

const retainDiagnostic = async (
  directory: string,
  id: string,
  fact: Parameters<typeof saveControllerFact>[1],
) => {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  await pruneDiagnostics(
    directory,
    await recentDiagnostics(directory),
    Buffer.byteLength(JSON.stringify(fact)) + 1,
  );
  await saveControllerFact(join(directory, 'controller-' + id + '.json'), fact);
};

/**
 * A controller failure that already carries its own stable code. The log keeps
 * the code and a safe generic message; the private receipt keeps the cause.
 */
export class ControllerOperationError extends Error {
  readonly code: string;
  /** The recovery step this failure names; `nextStep(code)` applies when absent. */
  readonly hint: string | undefined;

  constructor(code: string, message: string, options?: ErrorOptions & { hint?: string }) {
    super(message, options);
    this.name = 'ControllerOperationError';
    this.code = code;
    this.hint = options?.hint;
  }
}

/** Failures a retry cannot fix; the owning action ends as an error instead of looping. */
export const unrecoverableControllerCodes = [
  'CONTROLLER_RELEASE_MISSING',
  'CONTROLLER_REVIEWER_IMAGE_MISSING',
  'TRIAL_PLAN_SECRET_INVALID',
  'TRIAL_PLAN_SECRET_MISSING',
] as const;

export const isUnrecoverableControllerCode = (value: string) =>
  unrecoverableControllerCodes.some((code) => code === value);

export const isUnrecoverableControllerError = (error: unknown): error is ControllerOperationError =>
  error instanceof ControllerOperationError && isUnrecoverableControllerCode(error.code);

/**
 * A claimed attempt left the runtime phase without a launch grant. The recorder
 * keeps this cause instead of letting recovery release the attempt as an
 * unexplained abandonment. Only the skipped scopes are named.
 */
export class ControllerLaunchSkippedError extends ControllerOperationError {
  readonly scopes: ControllerScope[];

  constructor(scopes: ControllerScope[], message: string) {
    super('CONTROLLER_LAUNCH_SKIPPED', message);
    this.name = 'ControllerLaunchSkippedError';
    this.scopes = scopes;
  }
}

/** Every configured value that must never reach a durable failure message. */
export const controllerSecretValues = (config: ExecutionControllerConfig) =>
  Object.entries(config).flatMap(([key, value]) => {
    // A short value is a flag such as LOCAL_PLAN_SECRETS=1; redacting it would blank every "1".
    if (
      typeof value !== 'string' ||
      value.length < 4 ||
      !/TOKEN|KEY|SECRET|PASSWORD|DATABASE_URL/u.test(key)
    ) {
      return [];
    }
    if (!URL.canParse(value)) {
      return [value];
    }
    const url = new URL(value);
    return [value, url.password, decodeURIComponent(url.password)];
  });

/** Drop control characters so arbitrary driver text cannot forge a log line. */
export const controlStrippedText = (value: string) => value.replaceAll(/\p{Cc}+/gu, ' ').trim();

/** One durable explanation: control-stripped, whitespace-collapsed and bounded. */
const boundedControllerText = (value: string, maximum = 512) =>
  controlStrippedText(value).replaceAll(/\s+/gu, ' ').slice(0, maximum);

const nextSteps: Record<string, string> = {
  SANDBOX_PROVIDER_KEY_REJECTED:
    'Replace the sandbox secret with a valid provider key, choose it again with malm sandboxes use, then retry the execution.',
  SANDBOX_START_TIMEOUT:
    'Check the sandbox provider’s status and the sandbox secret, then retry the execution.',
  SANDBOX_FEATURE_UNSUPPORTED:
    'Choose a supported sandbox with malm sandboxes use, then retry the execution.',
  SANDBOX_ORPHAN_REMOVED:
    'Retry the execution; if it repeats, check the provider’s limits with malm sandboxes list.',
  SANDBOX_MODEL_SECRET_MISSING:
    'Add a model secret named after the provider with malm secrets add <anthropic|openai|deepseek> --use model, then retry the execution.',
  SANDBOX_PROVIDER_UNREACHABLE:
    'Retry the execution; if the provider stays unreachable, keep the sandbox identity and check the provider’s status before releasing its evidence.',
  TRIAL_PLAN_SECRET_MISSING:
    'Submit the evaluation again with malm eval execute so the CLI writes this execution’s plan login, or add a model secret with malm secrets add <provider> --use model and run on an API key.',
  TRIAL_PLAN_SECRET_INVALID:
    'Check that the saved plan login is a readable file owned by this user with mode 0600, then submit the evaluation again.',
};

const nextStepFallbacks: [string, string][] = [
  [
    'CHILD_',
    'Retry the execution. If it repeats, inspect the controller diagnostic receipt for this trial.',
  ],
  [
    'ATTEMPT_',
    'Restore the attempt prerequisite named by the code (for example credentials), then retry the execution.',
  ],
  [
    'EXECUTION_PREPARATION',
    'Inspect the controller diagnostic receipt for the preparation conflict, then retry the execution.',
  ],
];

/** An ApiError or a controller error may carry its own recovery hint; otherwise the code's stable one applies. */
const failureHint = (error: unknown, code: string) =>
  boundedControllerText(
    error instanceof ApiError
      ? error.hint
      : error instanceof ControllerOperationError && error.hint
        ? error.hint
        : nextStep(code),
  );

const nextStep = (code: string) =>
  nextSteps[code] ??
  nextStepFallbacks.find(([prefix]) => code.startsWith(prefix))?.[1] ??
  'Inspect the controller diagnostic receipt for this trial, fix the named cause, then retry the execution.';

/** An InvariantError's own code is not a controller cause; it keeps the generic launch failure. */
const failureCode = (error: unknown) =>
  error instanceof ApiError
    ? error.code
    : ((error instanceof InvariantError
        ? undefined
        : controllerErrorCodeSchema.safeParse(error).data?.code) ?? 'CONTROLLER_LAUNCH_FAILED');

/** Keep only a stable code and one bounded, control-stripped explanation. */
export const describeControllerFailure = (
  config: ExecutionControllerConfig,
  error: unknown,
  secretValues: readonly string[] = [],
): z.infer<typeof controllerFailureCauseSchema> => {
  const code = failureCode(error);
  const raw =
    error instanceof Error
      ? error.message
      : (controllerErrorMessageSchema.safeParse(error).data ??
        'The launch failed without an error message.');
  const message = boundedControllerText(
    redactSecrets(raw, [...controllerSecretValues(config), ...secretValues]),
  );
  return controllerFailureCauseSchema.parse({
    code,
    message: message || 'The launch failed without a usable explanation.',
    next: failureHint(error, code),
  });
};

export type ReportScope =
  ControllerScope | (z.infer<typeof controllerActionClaimSchema> & { trial_id?: string });

/** What a diagnostic report explains: its scope, event name and values to redact. */
export type ControllerErrorReport = {
  scope?: ReportScope | undefined;
  event?: string | undefined;
  secretValues?: readonly string[] | undefined;
};

const defaultEvent = (scope: ReportScope | undefined) =>
  scope
    ? 'trial_id' in scope
      ? 'controller_attempt_failed'
      : 'controller_action_failed'
    : 'controller_iteration_failed';

const stableReportCode = (error: unknown, event: string) => {
  if (error instanceof ApiError || error instanceof ControllerOperationError) {
    return error.code;
  }
  return event === 'controller_metrics_start_failed'
    ? 'CONTROLLER_METRICS_UNAVAILABLE'
    : 'CONTROLLER_OPERATION_FAILED';
};

const reportMessage = (error: unknown, event: string) => {
  if (error instanceof ApiError) {
    return error.message;
  }
  return event === 'controller_metrics_start_failed'
    ? 'Controller metrics could not start; execution coordination continues.'
    : 'Controller operation failed; preserve its scoped state for inspection.';
};

const diagnosticCauses = (
  config: ExecutionControllerConfig,
  error: unknown,
  secretValues: readonly string[] = [],
) => {
  const secrets = [...controllerSecretValues(config), ...secretValues];
  const causes: string[] = [];
  for (let cause = error; cause instanceof Error && causes.length < 4; cause = cause.cause) {
    causes.push(redactSecrets(cause.stack ?? cause.message, secrets).slice(0, 4096));
  }
  return causes;
};

const persistDiagnostic = async (
  config: ExecutionControllerConfig,
  error: unknown,
  report: { event: string; scope: ReportScope | undefined; causes: string[] },
) => {
  const observedAt = new Date().toISOString();
  const directory = join(config.CONTROLLER_STATE_DIRECTORY, 'diagnostics');
  const key = sha256(
    Buffer.from(
      JSON.stringify([directory, config.CONTROLLER_ID, report.event, report.scope, report.causes]),
    ),
  );
  let diagnosticId: string = randomUUID();
  let repeated: ReturnType<typeof recent.get>;
  const operation = pending.then(async () => {
    repeated = recent.get(key);
    if (repeated) {
      diagnosticId = repeated.id;
      repeated.last = observedAt;
      repeated.count++;
      return;
    }
    await retainDiagnostic(directory, diagnosticId, {
      diagnostic_id: diagnosticId,
      event: report.event,
      observed_at: observedAt,
      controller_id: config.CONTROLLER_ID,
      ...(error instanceof ApiError || error instanceof ControllerOperationError
        ? { code: error.code }
        : {}),
      scope: report.scope ?? null,
      causes: report.causes,
    });
    recent.set(key, { id: diagnosticId, first: observedAt, last: observedAt, count: 1 });
    if (recent.size > 32) {
      recent.delete(recent.keys().next().value ?? '');
    }
  });
  pending = operation.catch(() => {});
  try {
    await operation;
    return { saved: true, diagnosticId, repeated };
  } catch {
    // A full disk or unavailable diagnostic directory must not stop recovery.
    return { saved: false, diagnosticId, repeated: undefined };
  }
};

/** Private details explain failures; logs contain only safe messages and receipt identity. */
export const reportControllerError = async (
  config: ExecutionControllerConfig,
  error: unknown,
  report: ControllerErrorReport = {},
) => {
  const event = report.event ?? defaultEvent(report.scope);
  const causes = diagnosticCauses(config, error, report.secretValues);
  const { saved, diagnosticId, repeated } = await persistDiagnostic(config, error, {
    event,
    scope: report.scope,
    causes,
  });
  console.error(
    JSON.stringify({
      event,
      code: stableReportCode(error, event),
      message: reportMessage(error, event),
      hint: saved
        ? 'Ask the operator to inspect the private diagnostic receipt before changing or replaying work.'
        : 'The private diagnostic could not be saved. Check controller state storage and permissions; preserve existing work.',
      diagnostic_id: diagnosticId,
      diagnostic_saved: saved,
      ...(repeated
        ? {
            first_observed_at: repeated.first,
            observed_at: repeated.last,
            occurrences: repeated.count,
          }
        : {}),
      controller_id: config.CONTROLLER_ID,
      ...report.scope,
    }),
  );
};
