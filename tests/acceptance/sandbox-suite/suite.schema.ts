/**
 * The CLI's `--json` envelope and the evidence download receipt, as the suite
 * reads them. Only the fields this suite consumes are described; the CLI owns
 * the full shapes.
 */
import { z } from 'zod';

const envelope = <T extends z.ZodType>(data: T) => z.looseObject({ ok: z.literal(true), data });

export const failureEnvelopeSchema = z.looseObject({
  ok: z.literal(false),
  error: z.looseObject({
    code: z.string(),
    message: z.string(),
    hint: z.string().optional(),
  }),
});

export const setupResultSchema = envelope(z.looseObject({ evaluation_id: z.string() }));

export const executeResultSchema = envelope(
  z.looseObject({ execution: z.looseObject({ execution_id: z.string() }) }),
);

export const statusResultSchema = envelope(z.looseObject({ status: z.string() }));

/** The last line of `execution show --watch`: the observation the watch ended with. */
export const watchResultSchema = envelope(
  z.looseObject({ observation: z.looseObject({ resource_release: z.string() }) }),
);

export const downloadResultSchema = envelope(
  z.looseObject({ output: z.string(), files: z.number().int().nonnegative() }),
);

export const evidenceReceiptSchema = z.looseObject({
  complete: z.boolean(),
  manifest: z.looseObject({
    files: z.array(z.looseObject({ path: z.string(), bytes: z.number().int().nonnegative() })),
  }),
});

/** `execution results` carries the analysis the execution ran; the check reads only its state. */
export const resultsAnalysisSchema = envelope(
  z.looseObject({ analysis: z.looseObject({ state: z.string() }).nullable() }),
);

/** SlashInfra's token, VM and VM-list responses, as the suite reads them. */
export const vmSchema = z.looseObject({
  id: z.string(),
  url: z.string(),
  labels: z.record(z.string(), z.string()).nullish(),
});
export const tokenSchema = z.looseObject({ access_token: z.string() });
export const pageSchema = z.looseObject({
  svms: z.array(vmSchema),
  next_cursor: z.string().nullable(),
});

/** A downloaded grade file: the reviews the independent reviewer graded, by expectation. */
export const gradeFileSchema = z.looseObject({
  created_at: z.string(),
  reviews: z.array(z.looseObject({ expectation_id: z.string(), grade: z.string() })),
});

/** Daytona's sandbox list, volume list and process-execute responses, as the suite reads them. */
export const daytonaSandboxSchema = z.looseObject({
  id: z.string(),
  state: z.string().optional(),
  labels: z.record(z.string(), z.string()).nullish(),
  createdAt: z.string().optional(),
  toolboxProxyUrl: z.string().optional(),
});
export const daytonaSandboxPageSchema = z.looseObject({
  items: z.array(daytonaSandboxSchema),
  nextCursor: z.string().nullish(),
});
export const daytonaVolumeSchema = z.looseObject({
  id: z.string(),
  name: z.string(),
  state: z.string(),
});
export const daytonaVolumesSchema = z.array(daytonaVolumeSchema);
export const daytonaExecuteSchema = z.looseObject({
  exitCode: z.number().optional(),
  result: z.string(),
});
