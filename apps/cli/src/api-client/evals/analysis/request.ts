import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import type { z } from 'zod';
import { toJsonValue } from '@malm/contracts';
import {
  analysisPreviewSchema,
  analysisRequestSchema,
  analysisStatusSchema,
} from '@malm/eval-contracts';
import { CliError } from '../../../errors.ts';
import type { accountOptionsSchema } from '../../account.schema.ts';
import { loadAccount } from '../../account.ts';
import {
  apiClientError,
  ApiHttpError,
  readApiJson,
  requestApiJson,
  unsupportedCliVersion,
} from '../../client.ts';
import { readLocalJson, writeLocalJson } from '../../files/local.ts';
import { scopeFor, jsonHash } from '../setup/definition.ts';
import { submissionOutcomeUncertain } from '../outcome.ts';
import { analysisOptionsSchema, analysisReceiptSchema } from './analysis.schema.ts';

export const analysisPath = (org: string, _evaluation: string, execution: string) =>
  `/v1/orgs/${org}/executions/${execution}/analyses`;

type Account = Awaited<ReturnType<typeof loadAccount>>;
type Binding = ReturnType<typeof scopeFor>;
type Options = z.infer<typeof analysisOptionsSchema>;
type Receipt = z.infer<typeof analysisReceiptSchema>;
type Preview = z.infer<typeof analysisPreviewSchema>;

const receiptHash = (binding: Binding, options: Options, request: Receipt['request']) =>
  jsonHash({ binding, evaluation: options.evaluation, execution: options.execution, request });

const receiptMatches = (receipt: Receipt, binding: Binding, options: Options) =>
  receipt.origin === binding.origin &&
  receipt.profile === binding.profile &&
  receipt.organization_id === binding.organization_id &&
  receipt.evaluation_id === options.evaluation &&
  receipt.execution_id === options.execution &&
  receipt.request_sha256 === receiptHash(binding, options, receipt.request);

const resumeReceipt = async (options: Options, binding: Binding, resume: string) => {
  const receiptPath = resolve(resume);
  const receipt = await readLocalJson(receiptPath, analysisReceiptSchema);
  if (!receiptMatches(receipt, binding, options)) {
    throw apiClientError(
      'ANALYSIS_SCOPE_INVALID',
      'The analysis receipt belongs to a different account, execution or request.',
    );
  }
  return { receipt, receiptPath };
};

const readySelectionInvalid = (preview: Preview, options: Options) => {
  const ready = preview.ready_selection;
  if (options.source !== 'ready') {
    return ready !== undefined;
  }
  return (
    ready === undefined ||
    ready.selected !== ready.trials.length ||
    ready.total !== preview.trial_count ||
    jsonHash(ready.trials) !== ready.sha256
  );
};

const inventoryInvalid = (preview: Preview) =>
  preview.inventory !== undefined &&
  (preview.inventory.source_sha256 !== preview.baseline_sha256 ||
    preview.inventory.captured_attempts + preview.inventory.unavailable_attempts !==
      preview.trial_count);

const previewInvalid = (preview: Preview, options: Options) =>
  preview.evaluation_id !== options.evaluation ||
  preview.execution_id !== options.execution ||
  preview.reviewer_index !== options.reviewer ||
  readySelectionInvalid(preview, options) ||
  inventoryInvalid(preview);

type Call = { account: Account; path: string; signal: AbortSignal };

const readPreview = async ({ account, path, signal }: Call, options: Options) => {
  const query = [
    `reviewer_index=${String(options.reviewer)}`,
    ...(options.inventory ? ['include_inventory=true'] : []),
    ...(options.source === 'ready' ? ['source=ready'] : []),
  ];
  const preview = await readApiJson(
    { origin: account.origin, key: account.key, path: `${path}/preview?${query.join('&')}` },
    analysisPreviewSchema,
    { signal },
  );
  if (previewInvalid(preview, options)) {
    throw apiClientError(
      'ANALYSIS_SCOPE_INVALID',
      'The analysis preview belongs to a different execution, source, reviewer or inventory.',
    );
  }
  return preview;
};

const newReceipt = async (preview: Preview, binding: Binding, options: Options) => {
  const request = analysisRequestSchema.parse({
    request_id: randomUUID(),
    baseline_sha256: preview.baseline_sha256,
    settings_sha256: preview.settings_sha256,
    reviewer_index: options.reviewer,
    replaces_existing: options.replace,
  });
  const receipt = analysisReceiptSchema.parse({
    schema_version: 1,
    ...binding,
    evaluation_id: options.evaluation,
    execution_id: options.execution,
    request,
    source: options.source,
    request_sha256: receiptHash(binding, options, request),
    created_at: new Date().toISOString(),
  });
  const receiptPath = resolve(
    options.receipt ??
      join(
        process.env['MALM_HOME'] ?? join(homedir(), '.malm'),
        'receipts',
        'analyses',
        request.request_id + '.json',
      ),
  );
  await writeLocalJson(receiptPath, toJsonValue(receipt), true);
  return { receipt, receiptPath };
};

const postAnalysis = async ({ account, path, signal }: Call, receipt: Receipt) => {
  const analysis = await requestApiJson(
    { origin: account.origin, key: account.key, path },
    analysisStatusSchema,
    {
      method: 'POST',
      json: toJsonValue(receipt.request),
      statuses: [202],
      maxBytes: 65536,
      signal,
    },
  );
  if (
    analysis.evaluation_id !== receipt.evaluation_id ||
    analysis.execution_id !== receipt.execution_id ||
    analysis.source_sha256 !== receipt.request.baseline_sha256 ||
    analysis.settings_sha256 !== receipt.request.settings_sha256
  ) {
    throw apiClientError(
      'ANALYSIS_SCOPE_INVALID',
      'The analysis response differs from the saved request.',
    );
  }
  return analysis;
};

const submissionFailure = (error: unknown, receipt: Receipt, receiptPath: string) => {
  const uncertain = submissionOutcomeUncertain(error);
  return new CliError({
    code: uncertain ? 'ANALYSIS_UNCERTAIN' : 'ANALYSIS_REJECTED',
    message:
      error instanceof ApiHttpError
        ? error.message
        : 'The API may have accepted analysis. Preserve the original request.',
    hint:
      error instanceof ApiHttpError && !uncertain
        ? error.hint
        : 'Resume with the same IDs and --resume <receipt>. Do not create a replacement job.',
    details: {
      receipt_path: receiptPath,
      request_id: receipt.request.request_id,
      outcome_uncertain: uncertain,
      ...(error instanceof ApiHttpError
        ? { api_error: { code: error.code, message: error.message, hint: error.hint } }
        : {}),
    },
  });
};

export const submitAnalysis = async (
  selected: z.infer<typeof accountOptionsSchema>,
  raw: z.input<typeof analysisOptionsSchema>,
) => {
  const options = analysisOptionsSchema.parse(raw);
  const signal = AbortSignal.timeout(120000);
  const account = await loadAccount(selected, signal);
  const binding = scopeFor(account);
  const path = analysisPath(binding.organization_id, options.evaluation, options.execution);
  let saved: { receipt: Receipt; receiptPath: string };
  if (options.resume) {
    saved = await resumeReceipt(options, binding, options.resume);
  } else {
    const preview = await readPreview({ account, path, signal }, options);
    if (options.dryRun) {
      return { dry_run: true as const, ...preview };
    }
    if (!options.yes) {
      throw apiClientError(
        'ANALYSIS_AUTHORIZATION_REQUIRED',
        'Preview with --dry-run, then authorize this advisory model job with --yes.',
      );
    }
    saved = await newReceipt(preview, binding, options);
  }
  const { receipt, receiptPath } = saved;
  try {
    const analysis = await postAnalysis({ account, path, signal }, receipt);
    return {
      dry_run: false as const,
      analysis,
      receipt_path: receiptPath,
      source: receipt.source,
      baseline_sha256: receipt.request.baseline_sha256,
    };
  } catch (error) {
    if (unsupportedCliVersion(error)) {
      throw error;
    }
    throw submissionFailure(error, receipt, receiptPath);
  }
};
