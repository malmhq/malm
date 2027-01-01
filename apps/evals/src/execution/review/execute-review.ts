import { parseForwardedReviewer, forwardedReviewerEnvironment } from './forwarding/environment.ts';
import { execFile } from 'node:child_process';
import { v4 as randomUUID } from 'uuid';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { parseJson, InvariantError } from '@malm/contracts';
import { harnessModel } from '@malm/eval-contracts';
import { createDiagnosticRedactor } from '../../evidence/utils/diagnostic-redactor.ts';
import { acquireReviewCredentials, readPlanLoginSecrets } from './credentials.ts';
import { readReviewerLogs } from './read-reviewer-logs.ts';
import { ReviewCleanupError, openReviewNetwork } from './runtime/network.ts';
import { reviewTimeouts } from './limits.ts';
import { watchReviewSubmissions } from './watch-submissions.ts';
import {
  environmentArguments,
  hardeningArguments,
  labelArguments,
  mountArguments,
} from './docker-arguments.ts';
import { forwardedReviewerLifecycle } from './forwarding/lifecycle.ts';
import {
  reviewBackendResultSchema,
  type ReviewExecutionInput,
  type ReviewBackendResult,
} from './review-runtime.schema.ts';
import { EvaluationError } from '../errors.ts';
import { reviewFailures } from './errors.ts';

const execute = promisify(execFile);

type Forwarded = ReturnType<typeof parseForwardedReviewer>;
type Credentials = ReturnType<typeof acquireReviewCredentials>;
type Network = Awaited<ReturnType<typeof openReviewNetwork>>;

/** Everything one review attempt shares between its launch, failure and cleanup steps. */
type Attempt = {
  scratch: string;
  container: string;
  forwarded: Forwarded;
  lifecycle: ReturnType<typeof forwardedReviewerLifecycle>;
  cleanupOptions: { timeout: number };
  abort: () => void;
  credentials?: Credentials;
  network?: Network;
  created: boolean;
  started: boolean;
  executionSafe: boolean;
  preserveContainer: boolean;
  capturedOutput: string;
  capturedLogs: string[];
  cleanupError?: string;
};

const stopContainer = (attempt: Attempt) =>
  execute('docker', ['stop', '--time', '10', attempt.container], attempt.cleanupOptions);

const writeRequestFiles = async (input: ReviewExecutionInput, scratch: string) => {
  await mkdir(join(scratch, 'review'), { mode: 0o700 });
  await mkdir(join(scratch, 'request'), { mode: 0o700 });
  if (input.submissions) {
    await writeFile(
      join(scratch, 'request/review-schema.json'),
      JSON.stringify(input.submissions.schema),
      { mode: 0o600 },
    );
  }
  await writeFile(
    join(scratch, 'request/request.json'),
    JSON.stringify({
      agent: input.reviewer.harness === 'claude' ? 'claude-code' : input.reviewer.harness,
      model: harnessModel(input.reviewer),
      version: input.runtime.client_version,
      prompt: input.prompt,
      schema: input.schema,
      reasoning_effort: input.reasoningEffort ?? null,
    }),
    { mode: 0o600 },
  );
};

const createContainer = async (input: ReviewExecutionInput, attempt: Attempt) => {
  const { credentials, network, forwarded } = attempt;
  if (!credentials || !network) {
    throw new InvariantError('The reviewer container needs credentials and a network.');
  }
  const args = [
    ...hardeningArguments(attempt.container, network.network),
    ...mountArguments(input, attempt.scratch),
  ];
  if (forwarded) {
    Object.assign(
      credentials.environment,
      forwardedReviewerEnvironment(input.reviewer, forwarded.base_url, input.credential),
    );
  }
  const environment = { ...process.env, ...credentials.environment };
  args.push(...environmentArguments(input, { credentials, forwarded }));
  await attempt.lifecycle.create(() => execute('docker', args, { env: environment }));
  attempt.created = true;
};

const collectResult = async (
  input: ReviewExecutionInput,
  attempt: Attempt,
  completed: { credentials: Credentials; exit: { stdout: string } },
): Promise<ReviewBackendResult> => {
  const { container, scratch } = attempt;
  const redact = createDiagnosticRedactor(completed.credentials.secrets, 'structured');
  const captured = await execute('docker', ['logs', container], { maxBuffer: 16 * 1024 * 1024 });
  attempt.capturedOutput = redact(captured.stdout);
  attempt.capturedLogs.push(redact(captured.stderr));
  if (completed.exit.stdout.trim() !== '0') {
    throw new EvaluationError(reviewFailures.reviewerAdapterFailed(completed.exit.stdout.trim()));
  }
  const parsed = reviewBackendResultSchema.parse(parseJson(captured.stdout.trim()));
  if ('retryable' in parsed && parsed.retryable === false) {
    attempt.executionSafe = false;
  }
  attempt.capturedOutput = redact(parsed.output);
  attempt.capturedLogs.push(...(await readReviewerLogs(join(scratch, 'review'))).map(redact));
  const result: ReviewBackendResult = {
    ...parsed,
    output: redact(parsed.output),
    error: parsed.error ? redact(parsed.error) : null,
    logs: attempt.capturedLogs,
  };
  return input.signal?.aborted
    ? { ...result, status: 'cancelled', error: 'Reviewing was cancelled.' }
    : result;
};

const startAndCollect = async (
  input: ReviewExecutionInput,
  attempt: Attempt,
  credentials: Credentials,
): Promise<ReviewBackendResult> => {
  const { container, scratch } = attempt;
  input.signal?.addEventListener('abort', attempt.abort, { once: true });
  input.signal?.throwIfAborted();
  await attempt.lifecycle.start(() => execute('docker', ['start', container]));
  attempt.started = true;
  if (input.signal?.aborted) {
    await stopContainer(attempt);
  }
  const completion = execute(
    'docker',
    ['wait', container],
    input.signal ? { signal: input.signal } : {},
  );
  const exit = input.submissions
    ? await watchReviewSubmissions(join(scratch, 'review'), input.submissions, completion)
    : await completion;
  return collectResult(input, attempt, { credentials, exit });
};

const runAttempt = async (
  input: ReviewExecutionInput,
  attempt: Attempt,
): Promise<ReviewBackendResult> => {
  const credentials = acquireReviewCredentials(
    input.reviewer,
    input.credential,
    input.planLogin !== undefined,
  );
  attempt.credentials = credentials;
  credentials.secrets.push(...(await readPlanLoginSecrets(input.planLogin)));
  input.signal?.throwIfAborted();
  await writeRequestFiles(input, attempt.scratch);
  attempt.network = await openReviewNetwork(input.runtime, input.reviewer, {
    forwarded: attempt.forwarded,
    label: labelArguments(input.executionId, attempt.scratch),
  });
  await createContainer(input, attempt);
  return startAndCollect(input, attempt, credentials);
};

const failureMessage = (input: ReviewExecutionInput, attempt: Attempt, error: unknown) => {
  if (!attempt.executionSafe) {
    return `Reviewer stop could not be confirmed. Preserve scratch directory ${attempt.scratch} and container ${attempt.container}; verify termination before retrying.`;
  }
  return error instanceof Error
    ? createDiagnosticRedactor(attempt.credentials?.secrets ?? [input.credential])(error.message)
    : 'The reviewer could not complete. Preserve the saved attempt and check the pinned runtime.';
};

const failedAttempt = async (
  input: ReviewExecutionInput,
  attempt: Attempt,
  error: unknown,
): Promise<ReviewBackendResult> => {
  if (attempt.started) {
    const stopped = await stopContainer(attempt).then(
      () => true,
      () => false,
    );
    if (!stopped) {
      attempt.executionSafe = false;
      attempt.preserveContainer = true;
    }
  }
  return {
    status: input.signal?.aborted ? 'cancelled' : 'error',
    output: attempt.capturedOutput,
    usage: {},
    logs: attempt.capturedLogs,
    ...(!attempt.executionSafe || error instanceof ReviewCleanupError ? { retryable: false } : {}),
    error: failureMessage(input, attempt, error),
  };
};

const removeContainerAndNetwork = async (attempt: Attempt) => {
  const { container, scratch } = attempt;
  if (attempt.created && !attempt.preserveContainer) {
    await execute('docker', ['rm', '--force', container], attempt.cleanupOptions).catch(() => {
      attempt.preserveContainer = true;
      attempt.cleanupError = `Reviewer cleanup could not confirm removal of container ${container}. Preserve scratch directory ${scratch}; verify termination before retrying.`;
    });
  }
  await attempt.network?.close(attempt.preserveContainer).catch((error: Error) => {
    attempt.cleanupError = [attempt.cleanupError, error.message].filter(Boolean).join(' ');
  });
};

const settleAndRemoveScratch = async (attempt: Attempt) => {
  if (!(await attempt.lifecycle.settle(attempt.created && !attempt.preserveContainer))) {
    attempt.preserveContainer = true;
    attempt.cleanupError ??=
      'Reviewer Docker operation is unsettled; preserve private scratch and ownership.';
  }
  if (!attempt.preserveContainer && (attempt.executionSafe || !attempt.credentials)) {
    await rm(attempt.scratch, { recursive: true, force: true });
  }
};

const cleanUp = async (input: ReviewExecutionInput, attempt: Attempt) => {
  input.signal?.removeEventListener('abort', attempt.abort);
  try {
    await removeContainerAndNetwork(attempt);
  } finally {
    await settleAndRemoveScratch(attempt);
  }
};

const newAttempt = async (input: ReviewExecutionInput): Promise<Attempt> => {
  const forwarded = parseForwardedReviewer(input);
  const scratchRoot = input.scratchRoot ?? tmpdir();
  await mkdir(scratchRoot, { recursive: true, mode: 0o700 });
  const attemptId = randomUUID();
  const scratch = await mkdtemp(join(scratchRoot, `malm-review-attempt-${attemptId}-`));
  const container = `malm-reviewer-${attemptId}`;
  const cleanupOptions = { timeout: reviewTimeouts.cleanup * 1000 };
  return {
    scratch,
    container,
    forwarded,
    lifecycle: forwardedReviewerLifecycle(input, container, forwarded !== undefined),
    cleanupOptions,
    abort: () => {
      void execute('docker', ['stop', '--time', '10', container], cleanupOptions).catch(
        () => undefined,
      );
    },
    created: false,
    started: false,
    executionSafe: true,
    preserveContainer: false,
    capturedOutput: '',
    capturedLogs: [],
  };
};

/** Execute one fresh reviewer; retain only redacted protocol output and selected native logs. */
export const executeReview = async (input: ReviewExecutionInput): Promise<ReviewBackendResult> => {
  const attempt = await newAttempt(input);
  let result: ReviewBackendResult;
  try {
    result = await runAttempt(input, attempt);
  } catch (error) {
    result = await failedAttempt(input, attempt, error);
  } finally {
    await cleanUp(input, attempt);
  }
  return attempt.cleanupError
    ? {
        ...result,
        status: 'error',
        retryable: false,
        error: [result.error, attempt.cleanupError].filter(Boolean).join(' '),
      }
    : result;
};
