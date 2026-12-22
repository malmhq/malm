import { z } from 'zod';
import { resourceIdSchema, uuidSchema } from '@malm/contracts';
import { sha256Schema } from '@malm/eval-contracts';

/**
 * `orgId` is the product organization's external id (Better Auth UUID v7, a pre-switch 32-char id
 * or a retained `org_...` id). `revision` is `checkpoint_sha256`.
 */
export const browserOrganizationIdSchema = z.union([
  uuidSchema,
  z.string().regex(/^org_[A-Za-z0-9]+$/u),
  z.string().regex(/^[A-Za-z0-9]{32}$/u),
]);

/** The organization segment alone, read before the rest of the path is trusted. */
export const browserOrganizationParamsSchema = z.looseObject({
  orgId: browserOrganizationIdSchema,
});

export const browserReportParamsSchema = z.object({
  orgId: browserOrganizationIdSchema,
  evaluationId: resourceIdSchema,
  executionId: resourceIdSchema,
  revision: sha256Schema,
});

/** Explicit reader/frame/download selection; `Accept` decides when neither is present. */
export const browserReportQuerySchema = z.object({
  download: z.string().optional(),
  view: z.string().optional(),
});

/**
 * `orgId` is the product organization's external id; the ids select one analysis identity without
 * reusing the execution report revision.
 */
export const browserAnalysisParamsSchema = z.object({
  orgId: browserOrganizationIdSchema,
  evaluationId: resourceIdSchema,
  executionId: resourceIdSchema,
  analysisId: resourceIdSchema,
});
