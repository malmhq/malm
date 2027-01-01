import { execFile } from 'node:child_process';
import { lstat, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { createConnection } from 'node:net';
import { join } from 'node:path';
import { text } from 'node:stream/consumers';
import { promisify } from 'node:util';
import type { z } from 'zod';
import { parseJson } from '@malm/contracts';
import { harnessModel, sandboxProviderKeyRejectedCause } from '@malm/eval-contracts';
import type { providerReviewSandboxSchema } from '@malm/eval-contracts';
import { evidenceDigest } from '../../../evidence/review/package-evidence.ts';
import { createDiagnosticRedactor } from '../../../evidence/utils/diagnostic-redactor.ts';
import { evaluationRuntimeFile } from '../../../runtime-file.ts';
import { acquireReviewCredentials, readPlanLoginSecrets } from '../credentials.ts';
import {
  helperExitSchema,
  machineAnswerSchema,
  providerRefusalSchema,
  reviewBackendResultSchema,
} from '../review-runtime.schema.ts';
import type { ReviewBackendResult, ReviewExecutionInput } from '../review-runtime.schema.ts';
import { readReviewerLogs } from '../read-reviewer-logs.ts';
import { providerReviewDefinition } from './definition.ts';
import { EvaluationError } from '../../errors.ts';
import { reviewFailures } from '../errors.ts';

type ProviderSandbox = z.infer<typeof providerReviewSandboxSchema>;

/** The provider's proxy adds an API key at the model host; the sandbox gets this. A plan login is uploaded instead. */
const PROXY_PLACEHOLDER = 'malm-sandbox-proxy-placeholder';
const RESULT_LIMIT = 16 * 1024 ** 2;
const SUBMISSION_LIMIT = 1024 ** 2;

/** The provider's environment: the same key names, each value a placeholder. */
const placeholderEnvironment = (environment: Record<string, string>) =>
  Object.fromEntries(Object.keys(environment).map((name) => [name, PROXY_PLACEHOLDER]));

/** The reviewer process environment the sealed helper runs with, never the controller's. */
const helperEnvironment = (home: string) => ({
  PATH: '/usr/local/bin:/usr/bin:/bin',
  HOME: home,
  PYTHONDONTWRITEBYTECODE: '1',
  LITELLM_LOCAL_MODEL_COST_MAP: 'True',
});

/** A proxied sandbox gets placeholders; one with no header proxy carries the key like a trial. */
const reviewEnvironment = (input: ReviewExecutionInput, provider: ProviderSandbox) => {
  const { environment } = acquireReviewCredentials(
    input.reviewer,
    input.credential,
    input.planLogin !== undefined,
  );
  return provider.model_secret ? placeholderEnvironment(environment) : environment;
};

const adapterRequest = async (
  input: ReviewExecutionInput,
  options: { scratch: string; provider: ProviderSandbox },
) => {
  const definition = await providerReviewDefinition(input.reviewer);
  return JSON.stringify({
    // Harbor's environment class reads only these settings; the provider kind selects it.
    provider: {
      sandbox_timeout_sec: options.provider.sandbox_timeout_sec,
      labels: options.provider.labels,
      model_secret: options.provider.model_secret,
    },
    sandbox_provider: options.provider.provider,
    key_file: options.provider.key_file,
    ...(input.planLogin ? { plan_login_file: input.planLogin } : {}),
    session_id: options.provider.session_id,
    ...(options.provider.machine
      ? {
          reviews_at_once: options.provider.machine.reviews_at_once,
          memory_mb: options.provider.machine.memory_mb,
        }
      : {}),
    directory: options.scratch,
    snapshot: input.snapshot,
    snapshot_sha256: evidenceDigest(await readFile(join(input.snapshot, 'manifest.json'))),
    dockerfile: definition.dockerfile,
    files: definition.files,
    request: {
      agent: input.reviewer.harness === 'claude' ? 'claude-code' : input.reviewer.harness,
      model: harnessModel(input.reviewer),
      version: input.runtime.client_version,
      prompt: input.prompt,
      schema: input.schema,
      reasoning_effort: input.reasoningEffort ?? null,
    },
    model_environment: reviewEnvironment(input, options.provider),
    ...(input.submissions
      ? { submissions: { count: input.submissions.count, schema: input.submissions.schema } }
      : {}),
  });
};

/** Publish each expectation the reviewer wrote before it finished, once the sandbox is read. */
const publishSubmissions = async (
  directory: string,
  submissions: NonNullable<ReviewExecutionInput['submissions']>,
) => {
  for (let index = 0; index < submissions.count; index++) {
    const path = join(directory, `submission-${String(index)}.json`);
    const metadata = await lstat(path).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') {
        return null;
      }
      throw error;
    });
    if (!metadata) {
      continue;
    }
    if (!metadata.isFile() || metadata.isSymbolicLink() || metadata.size > SUBMISSION_LIMIT) {
      throw new EvaluationError(reviewFailures.reviewSubmissionInvalid);
    }
    await submissions.onSubmission(index, await readFile(path, 'utf8'));
  }
};

const refusalSteps = {
  SANDBOX_PROVIDER_KEY_REJECTED: sandboxProviderKeyRejectedCause.next,
  SANDBOX_PROVIDER_QUOTA_EXCEEDED:
    'Free capacity or upgrade the sandbox provider plan, then run it again.',
};

/** The provider's refusal as the helper reported it; any other failure stays unexplained. */
const providerRefusal = (error: unknown) => {
  const line = helperExitSchema.safeParse(error).data?.stderr.trim().split('\n').at(-1);
  try {
    return providerRefusalSchema.safeParse(parseJson(line ?? '')).data;
  } catch {
    return undefined;
  }
};

/**
 * A refusal the helper named has stopped its sandbox, so nothing needs recovery. Any other
 * failure may have left one running.
 */
const failureOutcome = (error: unknown, redact: (value: string) => string) => {
  const refusal = providerRefusal(error);
  return refusal
    ? {
        error: `${refusal.code}: ${redact(refusal.error).slice(0, 200)} ${refusalSteps[refusal.code]}`,
      }
    : {
        error:
          'The provider review failed before a result; preserve its sandbox and private scratch.',
        retryable: false,
      };
};

/** A transport failure leaves its redacted detail beside the scratch for a later look. */
const transportFailure = async ({
  scratch,
  redact,
  error,
  aborted,
}: {
  scratch: string;
  redact: (value: string) => string;
  error: unknown;
  aborted: boolean;
}): Promise<ReviewBackendResult> => {
  const detail = error instanceof Error ? error.message : 'Unknown reviewer transport error.';
  await writeFile(join(scratch, 'provider-review-error.txt'), redact(detail).slice(0, 65536), {
    mode: 0o600,
    flag: 'wx',
  }).catch(() => undefined);
  return {
    status: aborted ? 'cancelled' : 'error',
    output: '',
    usage: {},
    logs: [],
    ...failureOutcome(error, redact),
  };
};

/** A cancel that arrives while the helper finishes still settles the review as cancelled. */
const settledByCancel = (result: ReviewBackendResult, signal?: AbortSignal): ReviewBackendResult =>
  signal?.aborted ? { ...result, status: 'cancelled', error: 'Reviewing was cancelled.' } : result;

/** The adapter's result, with every value redacted before it leaves this process. */
const redactedResult = async (
  parsed: ReviewBackendResult,
  review: string,
  redact: (value: string) => string,
): Promise<ReviewBackendResult> => ({
  ...parsed,
  output: redact(parsed.output),
  error: parsed.error ? redact(parsed.error) : null,
  logs: (await readReviewerLogs(review)).map(redact),
});

/** Run the helper for this one review; it creates and deletes a sandbox of its own. */
const runHelper = async (
  input: ReviewExecutionInput,
  { python, scratch, request }: { python: string; scratch: string; request: string },
) => {
  const started = promisify(execFile)(
    python,
    [evaluationRuntimeFile('execution/review/provider/execute.py')],
    {
      env: helperEnvironment(scratch),
      maxBuffer: RESULT_LIMIT + 1024 ** 2,
      ...(input.signal ? { signal: input.signal } : {}),
    },
  );
  started.child.stdin?.on('error', () => {
    started.child.kill('SIGTERM');
  });
  started.child.stdin?.end(request);
  return parseJson((await started).stdout.trim());
};

/** Send the review to the run's open machine. Hanging up cancels it there. */
const askMachine = async (socket: string, request: string, signal?: AbortSignal) => {
  const connection = createConnection({ path: socket, ...(signal ? { signal } : {}) });
  connection.write(request + '\n');
  const answer = machineAnswerSchema.parse(parseJson(await text(connection)));
  if ('reply' in answer) {
    return answer.reply;
  }
  // The same last line a failed helper process leaves.
  throw Object.assign(new Error(answer.error), { stderr: JSON.stringify(answer) });
};

/**
 * Run one reviewer in a sandbox of the organization's provider: a run's review in the machine
 * the controller keeps open for it, an analysis in a sandbox of its own.
 */
export const executeProviderReview = async (
  input: ReviewExecutionInput,
  options: { directory: string; python: string; provider: ProviderSandbox },
): Promise<ReviewBackendResult> => {
  const credentials = acquireReviewCredentials(
    input.reviewer,
    input.credential,
    input.planLogin !== undefined,
  );
  credentials.secrets.push(...(await readPlanLoginSecrets(input.planLogin)));
  const redact = createDiagnosticRedactor(credentials.secrets, 'structured');
  input.signal?.throwIfAborted();
  await mkdir(options.directory, { recursive: true, mode: 0o700 });
  const scratch = await mkdtemp(join(options.directory, '.provider-reviewer-'));
  const request = await adapterRequest(input, { scratch, provider: options.provider });
  const { machine } = options.provider;
  let reply;
  try {
    reply = machine
      ? await askMachine(machine.socket, request, input.signal)
      : await runHelper(input, { python: options.python, scratch, request });
  } catch (error) {
    return transportFailure({
      scratch,
      redact,
      error,
      aborted: input.signal?.aborted === true,
    });
  }
  const review = join(scratch, 'review');
  if (input.submissions) {
    await publishSubmissions(review, input.submissions);
  }
  const result = await redactedResult(reviewBackendResultSchema.parse(reply), review, redact);
  return settledByCancel(result, input.signal);
};
