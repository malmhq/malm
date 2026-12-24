import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { toJsonValue } from '@malm/contracts';
import {
  executionSubmissionSchema,
  executionSelectionSchema,
  inputReferenceSchema,
  executionBuildSchema,
  type ExecutionBuild,
} from '@malm/eval-contracts';
import type { z } from 'zod';
import { cliErrors } from '../../../errors.ts';
import type { loadAccount } from '../../account.ts';
import { requestApiJson, readApiJson, apiClientError } from '../../client.ts';
import { readLocalJson, writeLocalJson } from '../../files/local.ts';
import { readDefinition, evaluationPath, jsonHash, type scopeFor } from '../setup/definition.ts';
import {
  executeOptionsSchema,
  submissionReceiptSchema,
  previewSchema,
} from './submission.schema.ts';

type Receipt = z.infer<typeof submissionReceiptSchema>;
type ExecuteOptions = z.infer<typeof executeOptionsSchema>;
type Selection = z.infer<typeof executionSelectionSchema>;

export type Target = {
  account: Awaited<ReturnType<typeof loadAccount>>;
  binding: ReturnType<typeof scopeFor>;
  id: string;
};
export type Submission = Target & { receipt: Receipt; receiptPath: string };

export const parseExecuteOptions = (raw: z.input<typeof executeOptionsSchema>): ExecuteOptions => {
  const result = executeOptionsSchema.safeParse(raw);
  if (result.success) {
    return result.data;
  }
  const [issue] = result.error.issues;
  const path = issue?.path.map(String).join('.');
  throw cliErrors.invalidArguments(
    `${path || 'Execute options'}: ${issue?.message ?? 'Invalid execute options.'}`,
  );
};

const packageSpec =
  /^(?:npm:(?<npm>.+)@(?<npmVersion>[^@]+)|pypi:(?<pypi>[^=]+)==(?<pypiVersion>.+))$/u;

const requestedBuild = ({ package: spec, mcpUrl }: ExecuteOptions) => {
  if (mcpUrl !== undefined) {
    return { kind: 'mcp-url', url: mcpUrl };
  }
  if (spec === undefined) {
    return undefined;
  }
  const parts = packageSpec.exec(spec)?.groups;
  if (!parts) {
    throw cliErrors.invalidArguments(
      '--package takes npm:<name>@<version> or pypi:<name>==<version>.',
    );
  }
  return parts['npm'] === undefined
    ? { kind: 'pypi', package: parts['pypi'], version: parts['pypiVersion'] }
    : { kind: 'npm', package: parts['npm'], version: parts['npmVersion'] };
};

/** The build this run tests instead of the saved one, checked before any request. */
export const buildFor = (options: ExecuteOptions): ExecutionBuild | undefined => {
  const requested = requestedBuild(options);
  if (!requested) {
    return undefined;
  }
  const result = executionBuildSchema.safeParse(requested);
  if (!result.success) {
    const flag = requested.kind === 'mcp-url' ? '--mcp-url' : '--package';
    throw cliErrors.invalidArguments(`${flag}: ${result.error.issues[0]?.message ?? 'Invalid.'}`);
  }
  return result.data;
};

export const selectionFor = (trial: string[], build: ExecutionBuild | undefined): Selection =>
  executionSelectionSchema.parse({
    ...(trial.length ? { trials: [...new Set(trial)].sort() } : {}),
    ...(build ? { build } : {}),
  });

export const requestPreview = (target: Target, selection: Selection) =>
  requestApiJson(
    {
      origin: target.account.origin,
      key: target.account.key,
      path: `${evaluationPath(target.binding.organization_id, target.id)}/executions/preview`,
    },
    previewSchema,
    { method: 'POST', json: toJsonValue(selection) },
  );

const receiptMatches = (receipt: Receipt, target: Target): boolean =>
  receipt.evaluation_id === target.id &&
  jsonHash(target.binding) ===
    jsonHash({
      origin: receipt.origin,
      profile: receipt.profile,
      organization_id: receipt.organization_id,
    }) &&
  receipt.request_sha256 === jsonHash(receipt.request);

export const loadSavedReceipt = async (resume: string, target: Target) => {
  const receiptPath = resolve(resume);
  const receipt = await readLocalJson(receiptPath, submissionReceiptSchema);
  if (!receiptMatches(receipt, target)) {
    throw apiClientError(
      'SUBMISSION_SCOPE_INVALID',
      'The receipt does not match this account, origin, evaluation or saved request.',
    );
  }
  return { receipt, receiptPath };
};

const sealedRequest = async (
  target: Target,
  selection: Selection,
  { commit, branch }: ExecuteOptions,
) => {
  const { account, binding, id } = target;
  const evaluation = await readDefinition(account, id);
  const inputs = await readApiJson(
    {
      origin: account.origin,
      key: account.key,
      path: `${evaluationPath(binding.organization_id, id)}/inputs`,
    },
    inputReferenceSchema,
  );
  if (inputs.revision !== evaluation.revision) {
    throw apiClientError(
      'INPUTS_STALE',
      'Run eval setup again to seal inputs for the current revision.',
    );
  }
  return executionSubmissionSchema.parse({
    evaluation_id: id,
    request_id: randomUUID(),
    expected_revision: evaluation.revision,
    input_sha256: inputs.sha256,
    ...selection,
    ...(commit ? { commit } : {}),
    ...(branch ? { branch } : {}),
  });
};

export const createReceipt = async (
  target: Target,
  options: ExecuteOptions,
  selection: Selection,
) => {
  const request = await sealedRequest(target, selection, options);
  const receipt = submissionReceiptSchema.parse({
    schema_version: 1,
    ...target.binding,
    evaluation_id: target.id,
    request,
    request_sha256: jsonHash(request),
    created_at: new Date().toISOString(),
  });
  const receiptPath = resolve(
    options.receipt ??
      join(
        process.env['MALM_HOME'] ?? join(homedir(), '.malm'),
        'receipts',
        'submissions',
        `${request.request_id}.json`,
      ),
  );
  await writeLocalJson(receiptPath, toJsonValue(receipt), true);
  return { receipt, receiptPath };
};
