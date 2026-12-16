import type { z } from 'zod';
import { ApiError } from '@malm/contracts';
import type { checkpointReferenceSchema } from '@malm/eval-contracts';
import type { analysisRowSchema } from './analysis.schema.ts';
import { analysisPrefix } from './artifacts.ts';

type AnalysisRow = z.infer<typeof analysisRowSchema>;
type FinishRow = Pick<
  AnalysisRow,
  | 'id'
  | 'org_id'
  | 'evaluation_id'
  | 'execution_id'
  | 'reused_analysis_id'
  | 'input_sha256'
  | 'cancel_requested_at'
>;
type Count = { value: number; min: number; current: number; max: number };

const maxBytes = 2147483647;
const maxOperations = 10000;

const countFits = ({ value, min, current, max }: Count) =>
  Number.isSafeInteger(value) && value >= min && current + value <= max;

/** Whether the row already reserved publication, or the new reservation overflows its allowance. */
export const reservationRejected = (
  row: AnalysisRow,
  request: { bytes: number; operations: number },
) =>
  Boolean(row.reserved_bytes || row.reserved_operations) ||
  !countFits({ value: request.bytes, min: 1, current: row.bytes, max: maxBytes }) ||
  !countFits({ value: request.operations, min: 1, current: row.operations, max: maxOperations });

/** The reservation left after a transfer; a publication transfer spends it first. */
export const remainingReservation = (
  row: AnalysisRow,
  grant: { bytes: number; operations: number; publication: boolean },
) => ({
  bytes: row.reserved_bytes - (grant.publication ? Math.min(grant.bytes, row.reserved_bytes) : 0),
  operations:
    row.reserved_operations -
    (grant.publication ? Math.min(grant.operations, row.reserved_operations) : 0),
});

export const grantRejected = (
  row: AnalysisRow,
  grant: { bytes: number; operations: number },
  reserved: { bytes: number; operations: number },
) =>
  row.released_at !== null ||
  !countFits({ value: grant.bytes, min: 0, current: row.bytes + reserved.bytes, max: maxBytes }) ||
  !countFits({
    value: grant.operations,
    min: 1,
    current: row.operations + reserved.operations,
    max: maxOperations,
  });

type FinishResult = {
  status: 'completed' | 'error' | 'cancelled';
  output?: z.infer<typeof checkpointReferenceSchema>;
  message?: string;
};

const assertCompletable = (row: FinishRow, result: FinishResult) => {
  if (
    result.status === 'completed' &&
    (!result.output || !row.input_sha256 || row.cancel_requested_at)
  ) {
    throw new ApiError({
      status: 409,
      code: 'ANALYSIS_OUTPUT_UNAVAILABLE',
      message:
        'Completed analysis requires its exact acknowledged output and no pending cancellation.',
    });
  }
};

const assertOutputBelongs = (row: FinishRow, output: z.infer<typeof checkpointReferenceSchema>) => {
  const prefix = analysisPrefix(row, row.reused_analysis_id ?? row.id);
  if (!row.input_sha256 || output.key !== `${prefix}/manifests/${output.sha256}`) {
    throw new ApiError({
      status: 409,
      code: 'ANALYSIS_OUTPUT_INVALID',
      message: 'Analysis output must belong to its analysis prefix and frozen input.',
    });
  }
};

/** Refuse a finish that has no acknowledged output or whose output is not this analysis's own. */
export const assertFinishable = (row: FinishRow, result: FinishResult) => {
  assertCompletable(row, result);
  if (result.output) {
    assertOutputBelongs(row, result.output);
  }
};
