/** The CLI's `--json` shapes as black-box tests read them: only the fields a test reads. */
import { z } from 'zod';

export const envelopeSchema = z.looseObject({
  ok: z.boolean(),
  data: z.unknown().optional(),
  next: z.string().optional(),
  error: z
    .looseObject({ code: z.string(), message: z.string(), hint: z.string().optional() })
    .optional(),
});

export const serverStatusSchema = z.looseObject({ api: z.looseObject({ reachable: z.boolean() }) });
export const serverDownSchema = z.looseObject({
  removed: z.boolean(),
  profile_removed: z.boolean(),
});

/** `server status`: whether the record is complete, and whether the API answers. */
export const serverStateSchema = z.looseObject({
  state: z.union([
    z.looseObject({ exists: z.literal(false) }),
    z.looseObject({ exists: z.literal(true), phase: z.string(), port: z.number().int() }),
  ]),
  api: z.looseObject({ reachable: z.boolean() }),
});

/** `server up` and `server reset`: the port, and the admin only when this run created one. */
export const serverUpSchema = z.looseObject({
  port: z.number().int(),
  admin: z.looseObject({ email: z.string() }).nullable(),
});
export const setupSchema = z.looseObject({ evaluation_id: z.string().min(1) });
export const executeSchema = z.looseObject({
  execution: z.looseObject({ execution_id: z.string().min(1), status: z.string() }),
});

/** A rerun's own request, which `show --watch --request` follows. */
export const rerunSchema = z.looseObject({
  execution: z.looseObject({ request_id: z.string().min(1) }),
});

/** `execution show` without --watch. */
export const showSchema = z.looseObject({
  status: z.string(),
  stage: z.string(),
  stages: z.looseObject({ trials: z.looseObject({ state: z.string() }) }),
});

export const resultsSchema = z.looseObject({ verdict: z.string().nullish() });
/** The dry run reports the trials it would start and no execution. */
export const dryRunSchema = z.looseObject({
  dry_run: z.boolean(),
  trial_count: z.number().int(),
  execution: z.unknown().optional(),
});

export const downloadSchema = z.looseObject({ complete: z.boolean() });

/** The `.malm-download.json` receipt beside each downloaded trial. */
export const receiptSchema = z.looseObject({
  complete: z.boolean(),
  manifest: z.looseObject({
    files: z.array(z.looseObject({ path: z.string(), bytes: z.number().int().nonnegative() })),
  }),
});

/** `eval list`: the evaluations the organization holds. */
export const evalListSchema = z.looseObject({ items: z.array(z.looseObject({ id: z.string() })) });
