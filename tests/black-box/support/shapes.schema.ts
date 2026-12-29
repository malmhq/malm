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

/** `status`: why the account has no Skills, when the automatic installation is off. */
export const accountSkillsSchema = z.looseObject({
  data: z.looseObject({ account_skills: z.string().optional() }),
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
/** `eval setup --init`: what the person is told to do before a run. */
export const initSchema = z.looseObject({ review: z.array(z.string()) });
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

export const evaluationShowSchema = z.looseObject({
  revision: z.number().int(),
  config: z.looseObject({ source: z.looseObject({ version: z.string() }) }),
});
export const executionListSchema = z.looseObject({
  items: z.array(z.looseObject({ id: z.string(), product_version: z.string().nullable() })),
});

export const resultsSchema = z.looseObject({ verdict: z.string().nullish() });
/** The dry run reports the trials it would start and no execution. */
export const dryRunSchema = z.looseObject({
  dry_run: z.boolean(),
  trial_count: z.number().int(),
  execution: z.unknown().optional(),
});

export const downloadSchema = z.looseObject({ complete: z.boolean() });

/** `execution download` once an analysis finished: its report and whether it is current. */
export const downloadAnalysisSchema = z.looseObject({
  complete: z.boolean(),
  analysis_id: z.string().min(1),
  analysis_current: z.boolean(),
});

/** `analysis/analysis.json` inside a download. */
export const analysisFileSchema = z.looseObject({
  analysis_id: z.string().min(1),
  status: z.string(),
});

/** `execution results`: the analysis the execution holds, and whether its report is current. */
export const resultsAnalysisSchema = z.looseObject({
  analysis: z
    .looseObject({
      state: z.string(),
      id: z.string().min(1),
      view_url: z.string().nullable(),
      report_current: z.boolean().nullable(),
    })
    .nullable(),
});

/** The `.malm-download.json` receipt beside each downloaded trial. */
export const receiptSchema = z.looseObject({
  complete: z.boolean(),
  manifest: z.looseObject({
    files: z.array(z.looseObject({ path: z.string(), bytes: z.number().int().nonnegative() })),
  }),
});

/** `eval list`: the evaluations the organization holds. */
export const evalListSchema = z.looseObject({ items: z.array(z.looseObject({ id: z.string() })) });

/** Every success envelope names a next step; an agent decides from it. */
export const successEnvelopeSchema = z.looseObject({
  schema_version: z.string().min(1),
  ok: z.literal(true),
  data: z.unknown().refine((value) => value !== undefined && value !== null),
  next: z.string().min(1),
});

/** Every failure envelope has a stable code, a recovery hint and a retry flag. */
export const failureEnvelopeSchema = z.looseObject({
  schema_version: z.string().min(1),
  ok: z.literal(false),
  error: z.looseObject({
    code: z.string().min(1),
    message: z.string().min(1),
    hint: z.string().min(1),
    retryable: z.boolean(),
  }),
});

/** `malm format`: `formatted` appears only when the file was rewritten. */
export const formatSchema = z.looseObject({
  valid: z.literal(true),
  formatted: z.literal(true).optional(),
});

/** The files one `malm format` run checked. */
export const filesSchema = z.looseObject({ files: z.array(z.string()) });

/** The paths `malm format` lists for a file that fails the schema. */
export const formatDetailsSchema = z.looseObject({
  fields: z.array(z.looseObject({ path: z.array(z.union([z.string(), z.number()])) })),
});

const stageSchema = z.strictObject({
  state: z.string(),
  done: z.number().int(),
  total: z.number().int(),
  failed: z.number().int(),
  reason: z.string().optional(),
});
const stagesSchema = z.strictObject({
  trials: stageSchema,
  review: stageSchema,
  analysis: stageSchema,
});

/** `execution show`: where the run is, per stage, and how it ended. */
export const statusSchema = z.looseObject({
  id: z.string().min(1),
  status: z.string(),
  stage: z.string(),
  stages: stagesSchema,
  analysis: z.looseObject({ step: z.string().nullable(), updated_at: z.string() }).nullish(),
  verdict: z.string().nullable(),
  failure: z
    .looseObject({ stage: z.string(), code: z.string(), message: z.string(), next: z.string() })
    .nullable(),
  updated_at: z.string(),
});

/** One `{"event":"progress",…}` line a watch prints before its envelope. */
export const progressEventSchema = z.strictObject({
  event: z.literal('progress'),
  status: z.string(),
  stage: z.string(),
  stages: stagesSchema,
});

/** One `{"event":"progress",…}` line of `server logs --json`. */
export const logLineSchema = z.strictObject({ event: z.literal('progress'), line: z.string() });

/** `execution show --watch`: the last status it read and why the watch ended. */
export const watchSchema = z.looseObject({
  execution: statusSchema.nullable(),
  observation: z.looseObject({
    reason: z.string(),
    grading: z.string(),
    message: z.string(),
    next_action: z.looseObject({ argv: z.array(z.string()) }),
  }),
});

export const cancelSchema = z.looseObject({
  execution: z.looseObject({ id: z.string().min(1), status: z.string() }),
  cancellation_recorded: z.boolean(),
  analysis_cancel_requested: z.boolean(),
});

/** `execution show` after a cancel, and `execution trials` of a finished run. */
export const cancelledShowSchema = z.looseObject({ cancel_requested_at: z.iso.datetime() });
export const trialTimesSchema = z.looseObject({
  items: z
    .array(
      z.looseObject({
        status: z.literal('completed'),
        started_at: z.iso.datetime(),
        finished_at: z.iso.datetime(),
      }),
    )
    .length(1),
});

/** `execution grade|rerun --dry-run`: the selection a real request would submit. */
export const savedPreviewSchema = z.looseObject({
  dry_run: z.literal(true),
  execution_id: z.string().min(1),
  task_reruns: z.boolean(),
});

export const resultsIdSchema = z.looseObject({ execution_id: z.string().min(1) });
/** The request a `grade` submission opened, which `show --watch --request` follows. */
export const gradeSchema = z.looseObject({
  execution: z.looseObject({ request_id: z.string().min(1), action: z.string() }),
});

/** The follow-up a failed command offers an agent: an argv to run. */
export const nextActionDetailsSchema = z.looseObject({
  next_action: z.looseObject({ argv: z.array(z.string()) }),
});

/** Any JSON object, for a test that edits a fixture before writing it back. */
export const jsonObjectSchema = z.record(z.string(), z.unknown());

/** An `eval.json` read only to replace one field. */
export const evalFileSchema = z.record(z.string(), z.unknown());

/** An `eval.json` read to grow its agents and scenarios. */
export const matrixFileSchema = z.looseObject({
  agents: z.looseObject({ trials: z.array(z.looseObject({})) }),
  scenarios: z.array(
    z.looseObject({
      preparation: z.unknown().optional(),
      requirements: z.array(z.looseObject({ id: z.string() })),
    }),
  ),
});

/** The execution record a download keeps: the eval's env entries, secrets by name. */
export const executionRecordSchema = z.looseObject({
  config: z.looseObject({
    env: z.record(z.string(), z.looseObject({ secret: z.string().optional() })),
  }),
});

/** The part of an installed Skills marker and of the CLI package.json the install tests read. */
export const skillsMarkerSchema = z.object({ version: z.string() }).loose();
export const packageVersionSchema = z.object({ version: z.string() });

/** `GET /v1/me`: the organization a credential acts in. */
export const identitySchema = z.looseObject({ organization: z.looseObject({ id: z.string() }) });

/** `execution results`: each trial's two call counts. */
export const callCountsSchema = z.looseObject({
  results: z.looseObject({
    execution: z.looseObject({
      trials: z.array(
        z.looseObject({
          scenario_id: z.string(),
          result: z.string(),
          facts: z.looseObject({ actions: z.number() }),
          interface_calls: z.looseObject({ confirmed_calls: z.number(), coverage: z.string() }),
        }),
      ),
    }),
  }),
});

/** `execution results`: when each trial and its review took a slot, and started. */
export const claimTimesSchema = z.looseObject({
  results: z.looseObject({
    execution: z.looseObject({
      trials: z
        .array(
          z.looseObject({
            claimed_at: z.iso.datetime(),
            started_at: z.iso.datetime(),
            judging: z.looseObject({
              claimed_at: z.iso.datetime(),
              started_at: z.iso.datetime(),
            }),
          }),
        )
        .length(1),
    }),
  }),
});

/** `execution results`: each trial's verdict, interface calls and findings. */
export const skillResultsSchema = z.looseObject({
  results: z.looseObject({
    execution: z.looseObject({
      trials: z.array(
        z.looseObject({
          scenario_id: z.string(),
          result: z.string(),
          interface_calls: z.looseObject({ confirmed_calls: z.number(), coverage: z.string() }),
          findings: z.array(z.looseObject({ explanation: z.string() })),
        }),
      ),
    }),
  }),
});

/** A canary `eval.json` with its one scenario, to copy it. */
export const oneScenarioSchema = z.looseObject({ scenarios: z.tuple([z.looseObject({})]) });

/** What an `eval setup --init` starter installs and tests. */
export const starterSchema = z
  .looseObject({ interface: z.looseObject({}), source: z.looseObject({}) })
  .transform(({ interface: target, source }) => ({ interface: target, source }));

/** The files `eval setup` uploaded and what its folders left out. */
export const uploadSchema = z.object({
  files: z.array(z.object({ path: z.string() })),
  skipped: z.array(z.object({ path: z.string(), reason: z.string() })),
});

export const namedSchema = z.looseObject({ config: z.looseObject({ name: z.string() }) });
export const synchronizationSchema = z.looseObject({
  last_synchronization: z.looseObject({ matches_local_configuration: z.boolean() }),
});
export const referencesSchema = z.looseObject({ references: z.array(z.looseObject({})) });
export const lockReferencesSchema = z.looseObject({
  entries: z.array(z.looseObject({ references: z.array(z.looseObject({})) })),
});

/** `execution results` with each failed trial's cause. */
export const killedResultsSchema = z.looseObject({
  status: z.string(),
  trial_failures: z.array(z.looseObject({ message: z.string() })),
  results: z.looseObject({
    execution: z.looseObject({
      trials: z.array(
        z.looseObject({
          scenario_id: z.string(),
          execution_status: z.string(),
          result: z.string(),
        }),
      ),
    }),
  }),
});

/** The real-use eval files and what a simulated trial reads back. */
export const seedSchema = z.looseObject({
  scenarios: z.array(z.looseObject({ id: z.string(), prompt: z.string() })),
});
export const signInSchema = z.looseObject({
  setup: z.tuple([z.string()]),
  env: z.record(z.string(), z.unknown()),
});
export const trialPageSchema = z.looseObject({
  items: z.array(z.looseObject({ trial_id: z.string(), scenario_id: z.string() })),
});
export const publishedSchema = z.looseObject({ public_address: z.url() });
