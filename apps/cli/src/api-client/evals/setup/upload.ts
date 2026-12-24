import { Readable } from 'node:stream';
import { toJsonValue } from '@malm/contracts';
import {
  inputPlanRequestSchema,
  inputReferenceSchema,
  inputUploadPlanSchema,
} from '@malm/eval-contracts';
import type { z } from 'zod';
import type { loadAccount } from '../../account.ts';
import { ApiHttpError, apiClientError, readApiJson, requestApiJson } from '../../client.ts';
import type { openInputs } from './files.ts';
import type { setupOperationSchema } from './setup.schema.ts';
import { uploadFileReplySchema } from './setup.schema.ts';
import { evaluationPath, jsonHash } from './definition.ts';

type Account = Awaited<ReturnType<typeof loadAccount>>;
type Operation = z.infer<typeof setupOperationSchema>;
type UploadPlan = z.infer<typeof inputUploadPlanSchema>;
type PlanRequest = z.infer<typeof inputPlanRequestSchema>;
type Progress = (stage: string, input?: { path: string; index: number }) => void;

const readPlan = async (account: Account, id: string) => {
  try {
    return await readApiJson(
      {
        origin: account.origin,
        key: account.key,
        path: `/v1/orgs/${account.identity.organization.id}/uploads/${id}`,
      },
      inputUploadPlanSchema,
    );
  } catch (error) {
    if (error instanceof ApiHttpError && error.status === 404) {
      return null;
    }
    throw error;
  }
};

const filesDiffer = (plan: UploadPlan, request: PlanRequest) =>
  jsonHash(plan.files) !== jsonHash(request.files);

/** The upload plan saved in the receipt, which must still match the declared inputs. */
const readSavedPlan = async (account: Account, operation: Operation, request: PlanRequest) => {
  if (!operation.upload_id) {
    return null;
  }
  const plan = await readPlan(account, operation.upload_id);
  if (plan?.id !== operation.upload_id || filesDiffer(plan, request)) {
    throw apiClientError(
      'UPLOAD_CONFLICT',
      'The saved upload plan is missing or changed. Preserve the receipt and resolve it before setup.',
    );
  }
  if (plan.revision !== request.expected_revision) {
    throw apiClientError(
      'UPLOAD_CONFLICT',
      'Another upload plan has different inputs. Finish or resolve it before setup.',
    );
  }
  return plan;
};

const createPlan = async (account: Account, root: string, request: PlanRequest) => {
  try {
    return await requestApiJson(
      { origin: account.origin, key: account.key, path: `${root}/uploads` },
      inputUploadPlanSchema,
      { method: 'POST', json: toJsonValue(request), statuses: [201] },
    );
  } catch (error) {
    const activeUpload =
      error instanceof ApiHttpError &&
      error.code === 'EVALUATION_UPLOAD_ACTIVE' &&
      typeof error.details?.['upload_id'] === 'string'
        ? await readPlan(account, error.details['upload_id'])
        : null;
    if (!activeUpload) {
      throw error;
    }
    return activeUpload;
  }
};

export const uploadMissingFiles = async (
  account: Account,
  plan: UploadPlan,
  upload: { files: Awaited<ReturnType<typeof openInputs>>; progress?: Progress | undefined },
) => {
  for (const [index, item] of upload.files.entries()) {
    if (plan.completed.includes(index)) {
      continue;
    }
    const stream =
      item.descriptor.bytes === 0
        ? Readable.from([])
        : item.file.createReadStream({
            autoClose: false,
            start: 0,
            end: item.descriptor.bytes - 1,
          });
    upload.progress?.('upload_input', { path: item.descriptor.path, index });
    const uploaded = await requestApiJson(
      {
        origin: account.origin,
        key: account.key,
        path: `/v1/orgs/${account.identity.organization.id}/uploads/${plan.id}/files/${String(index)}`,
      },
      uploadFileReplySchema,
      { method: 'PUT', stream, bytes: item.descriptor.bytes },
    );
    if (uploaded.uploaded !== index || uploaded.sha256 !== item.descriptor.sha256) {
      throw apiClientError('UPLOAD_INVALID', 'The upload acknowledgement differs from its file.');
    }
  }
};

export const sealInputs = async (account: Account, planId: string, expectedRevision: number) => {
  const reference = await requestApiJson(
    {
      origin: account.origin,
      key: account.key,
      path: `/v1/orgs/${account.identity.organization.id}/uploads/${planId}/complete`,
    },
    inputReferenceSchema,
    { method: 'POST' },
  );
  if (reference.revision !== expectedRevision) {
    throw apiClientError('UPLOAD_CONFLICT', 'The sealed inputs belong to another revision.');
  }
  return reference;
};

/** Reuse the saved upload plan or create one, and require it to match the declared inputs. */
const resolvePlan = async (
  account: Account,
  operation: Operation & { evaluation_id: string },
  progress: Progress | undefined,
) => {
  progress?.('read_upload_plan');
  const request = inputPlanRequestSchema.parse({
    expected_revision: operation.expected_revision,
    files: operation.files,
  });
  const saved = await readSavedPlan(account, operation, request);
  progress?.('create_upload_plan');
  const root = evaluationPath(account.identity.organization.id, operation.evaluation_id);
  const plan = saved ?? (await createPlan(account, root, request));
  if (plan.revision !== request.expected_revision || filesDiffer(plan, request)) {
    throw apiClientError(
      'UPLOAD_CONFLICT',
      'The upload response differs from the declared inventory.',
    );
  }
  return plan;
};

export const uploadInputs = async (
  account: Account,
  operation: Operation,
  upload: {
    files: Awaited<ReturnType<typeof openInputs>>;
    savePlan: (id: string) => Promise<void>;
    progress?: Progress;
  },
) => {
  const { files, savePlan, progress } = upload;
  if (!operation.evaluation_id || !operation.expected_revision) {
    throw apiClientError('SETUP_INCOMPLETE', 'Definition must be saved before inputs.');
  }
  const plan = await resolvePlan(
    account,
    { ...operation, evaluation_id: operation.evaluation_id },
    progress,
  );
  await savePlan(plan.id);
  if (plan.state === 'open') {
    await uploadMissingFiles(account, plan, { files, progress });
  }
  progress?.('seal_inputs');
  return sealInputs(account, plan.id, operation.expected_revision);
};
