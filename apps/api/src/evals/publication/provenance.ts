import { ApiError, canonicalJson, sha256, toJsonValue } from '@malm/contracts';
import type { z } from 'zod';
import type { runRecordSchema } from '@malm/eval-contracts';

type ExecutionScope = { executionId: string; evaluationId: string };
type ExecutionRecord = z.infer<typeof runRecordSchema>;
type CheckedManifest = { config_sha256: string; ephemeral_redaction_sha256?: string[] | undefined };

const unavailable = () =>
  new ApiError({
    status: 409,
    code: 'PUBLICATION_SECRETS_UNAVAILABLE',
    message: 'Original publication credential checks are unavailable.',
    hint: 'Restore access to the original approved credential version in the Malm store, or use evidence with verified temporary-credential provenance. Then retry publication of the existing evaluation.',
  });

/** Every redaction fingerprint the record carries is the checkpoint's own or one of `values`. */
export const checkRecordProvenance = (
  scope: Pick<ExecutionScope, 'executionId' | 'evaluationId'>,
  evidence: {
    manifest: Pick<CheckedManifest, 'config_sha256' | 'ephemeral_redaction_sha256'>;
    record: Pick<ExecutionRecord, 'execution_id' | 'evaluation_id' | 'redaction_sha256'> & {
      config: Parameters<typeof toJsonValue>[0];
    };
  },
  values: string[],
) => {
  const { manifest, record } = evidence;
  if (
    record.execution_id !== scope.executionId ||
    record.evaluation_id !== scope.evaluationId ||
    canonicalJson(toJsonValue(record.config)).hash !== manifest.config_sha256 ||
    !record.redaction_sha256 ||
    (manifest.ephemeral_redaction_sha256 ?? []).some(
      (hash) => !record.redaction_sha256?.includes(hash),
    ) ||
    record.redaction_sha256.some(
      (hash) =>
        !manifest.ephemeral_redaction_sha256?.includes(hash) &&
        !values.some((value) => sha256(Buffer.from(value)) === hash),
    )
  ) {
    throw unavailable();
  }
};
