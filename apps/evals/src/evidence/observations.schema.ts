import { z } from 'zod';
import { checkEvidenceReferenceSchema } from '@malm/eval-contracts';

const evidence = z.array(checkEvidenceReferenceSchema);
const knownAttributionSchema = z.object({ status: z.literal('known') }).strict();
const unknownAttributionSchema = z
  .object({ status: z.literal('unknown'), reason: z.string().min(1) })
  .strict();
const attributionSchema = z.discriminatedUnion('status', [
  knownAttributionSchema,
  unknownAttributionSchema,
]);
export const callOrderingSchema = z
  .object({
    scope: z.string().min(1),
    basis: z.enum(['trace', 'clock']),
    started: z.number().int().nonnegative(),
    completed: z.number().int().nonnegative().nullable(),
    evidence: evidence.min(1),
  })
  .strict()
  .refine(
    (position) => position.completed === null || position.completed >= position.started,
    'Completion must not precede invocation.',
  );
export type CallOrdering = z.infer<typeof callOrderingSchema>;

const callFields = {
  id: z.string(),
  ordering: z.array(callOrderingSchema).min(1).optional(),
  timestamp: z.string().optional(),
  arguments: z.json(),
  output: z.json(),
  text_output: z.string().nullable().optional(),
  output_complete: z.boolean(),
  json_valid: z
    .boolean()
    .nullable()
    .describe('Whether the captured output is valid JSON; null when output is unavailable.'),
  evidence,
};

export const cliObservationSchema = z
  .object({
    ...callFields,
    source: z.enum(['shell', 'recorder']).optional(),
    shell_call_id: z.string().nullable(),
    source_start: z.number().int().nonnegative(),
    source_end: z.number().int().nonnegative(),
    command: z.array(z.string().nullable()).min(1),
    execution: attributionSchema,
    exit_attribution: attributionSchema,
    output_attribution: attributionSchema,
    exit_code: z.number().int().nullable(),
  })
  .strict();

/** The native shell result belongs to the entire submission, not each command inside it. */
export const shellSubmissionSchema = z
  .object({
    ...callFields,
    command: z.string().nullable(),
    state: z.enum(['completed', 'incomplete', 'unknown', 'conflicting']),
    exit_code: z.number().int().nullable(),
    interpretation: z.enum(['pending', 'parsed', 'unsupported', 'invalid']),
    limitations: z.array(z.string()),
  })
  .strict();

export const mcpObservationSchema = z
  .object({
    ...callFields,
    server: z.string(),
    tool: z.string(),
    success: z.boolean().nullable(),
  })
  .strict();
export const nativeToolObservationSchema = z
  .object({ ...callFields, tool: z.string(), success: z.boolean().nullable() })
  .strict();

export const fileObservationSchema = z
  .object({
    path: z.string().describe('Requested container path, not a host path.'),
    exists: z.boolean().nullable(),
    bytes: z.number().int().nonnegative().nullable(),
    sha256: z.string().nullable(),
    evidence,
    limitation: z.string().nullable(),
  })
  .strict();

type ObservationSet = { shell: ShellSubmission[]; cli: CliObservation[] };

const shellNeedsLimitation = (shell: ShellSubmission) =>
  ['invalid', 'unsupported'].includes(shell.interpretation) && !shell.limitations.length;

const shellIsIncomplete = (shell: ShellSubmission) =>
  !shell.evidence.length || shell.interpretation === 'pending' || shellNeedsLimitation(shell);

const hasDuplicates = (ids: string[]) => new Set(ids).size !== ids.length;

const commonCliRules: [(call: CliObservation) => boolean, string][] = [
  [(call) => !call.evidence.length, 'A candidate command must reference its original evidence.'],
  [
    (call) => (call.exit_attribution.status === 'known') !== (call.exit_code !== null),
    'A known exit requires an exit code; an unknown exit must not contain one.',
  ],
  [
    (call) =>
      call.output_attribution.status === 'unknown' &&
      (call.output !== null || call.output_complete || call.json_valid !== null),
    'Unknown output must not contain an attributed value or completeness/JSON claims.',
  ],
  [
    (call) =>
      call.execution.status === 'unknown' &&
      (call.exit_code !== null || call.output_attribution.status === 'known'),
    'Unconfirmed execution cannot have an attributed process exit or output.',
  ],
];

const rangeOutsideShell = (call: CliObservation, shell: ShellSubmission) =>
  call.source_end <= call.source_start || call.source_end > (shell.command?.length ?? 0);

const executionUnconfirmed = (call: CliObservation, shell: ShellSubmission) =>
  call.execution.status === 'known' && (shell.state !== 'completed' || call.command.includes(null));

const shellCliMessages = (call: CliObservation, shell: ShellSubmission | undefined): string[] => {
  if (!shell) {
    return ['The candidate command references a missing shell submission.'];
  }
  return [
    ...(rangeOutsideShell(call, shell)
      ? ['The candidate command range must be inside its parent shell text.']
      : []),
    ...(executionUnconfirmed(call, shell)
      ? ['Confirmed execution requires a completed shell result and resolved command arguments.']
      : []),
  ];
};

const recorderCliMessages = (call: CliObservation): string[] =>
  call.shell_call_id !== null || call.command.includes(null)
    ? ['Recorder observations require resolved arguments and no inferred shell association.']
    : [];

const cliMessages = (call: CliObservation, shell: ShellSubmission | undefined): string[] => [
  ...commonCliRules.filter(([failed]) => failed(call)).map(([, message]) => message),
  ...(call.source === 'recorder' ? recorderCliMessages(call) : shellCliMessages(call, shell)),
];

const checkObservationConsistency = (observations: ObservationSet, context: z.RefinementCtx) => {
  if (hasDuplicates(observations.shell.map((shell) => shell.id))) {
    context.addIssue({
      code: 'custom',
      path: ['shell'],
      message: 'Shell submission IDs must be unique.',
    });
  }
  for (const [index, shell] of observations.shell.entries()) {
    if (shellIsIncomplete(shell)) {
      context.addIssue({
        code: 'custom',
        path: ['shell', index],
        message:
          'Every shell submission needs evidence and a completed interpretation or a specific limitation.',
      });
    }
  }
  if (hasDuplicates(observations.cli.map((call) => call.id))) {
    context.addIssue({
      code: 'custom',
      path: ['cli'],
      message: 'Candidate-command IDs must be unique.',
    });
  }
  for (const [index, call] of observations.cli.entries()) {
    const shell = observations.shell.find((entry) => entry.id === call.shell_call_id);
    for (const message of cliMessages(call, shell)) {
      context.addIssue({ code: 'custom', path: ['cli', index], message });
    }
  }
};

/** A task call that loaded or invoked a Skill of the plugin under test. */
export const skillObservationSchema = z.object({ id: z.string(), evidence }).strict();

/** Source readers supply facts, never check verdicts. Null means unknown, not zero. */
export const gradingObservationsSchema = z
  .object({
    shell: z.array(shellSubmissionSchema),
    cli: z.array(cliObservationSchema),
    mcp: z.array(mcpObservationSchema),
    native_tools: z.array(nativeToolObservationSchema).optional(),
    skills: z.array(skillObservationSchema).optional(),
    files: z.array(fileObservationSchema),
    call_coverage: z
      .enum(['complete', 'partial', 'unavailable'])
      .describe(
        'Completeness within the evidence source scope. Recorder coverage describes retained wrapper invocations, not processes that bypass the wrapper. Individual output completeness is tracked separately.',
      ),
    call_count_evidence: evidence.describe(
      'Evidence establishing the task call trace used for interface-call counting, including traces with zero calls.',
    ),
    limitations: z.array(z.string()),
  })
  .strict()
  .superRefine(checkObservationConsistency);

export type CliObservation = z.infer<typeof cliObservationSchema>;
export type McpObservation = z.infer<typeof mcpObservationSchema>;
export type NativeToolObservation = z.infer<typeof nativeToolObservationSchema>;
export type FileObservation = z.infer<typeof fileObservationSchema>;
export type GradingObservations = z.infer<typeof gradingObservationsSchema>;
export type ShellSubmission = z.infer<typeof shellSubmissionSchema>;
