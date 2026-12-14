import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import {
  gradeSchema,
  evalConfigSchema,
  evaluationResultsArtifactSchema,
  preparedEvalCandidateSchema,
  runRecordSchema,
  trialRecordSchema,
  type EvalAuthMethod,
  type TrialRecord,
} from '@malm/eval-contracts';
import { readResults } from '../read-results.ts';
import { saveGrade } from '../../storage/grade-storage.ts';
import { saveRunRecord } from '../../storage/execution-storage.ts';
import { saveTrialRecord } from '../../storage/trial-storage.ts';
import { interruptionFixturesSchema } from './interruption.schema.ts';

const fixtures = join(import.meta.dirname, '../../../../../fixtures/results-interruptions');
const retainedArtifact = join(fixtures, 'retained-api-key-results.json');
const scenarioId = 'call-the-fixture';
const trialId = 'scenario-0-coding-agent-0-repeat-1';

type Variant =
  | 'quota'
  | 'revoked'
  | 'cancelled'
  | 'plan-completed'
  | 'api-key-completed'
  | 'api-key-quota'
  | 'unrelated'
  | 'prose-only'
  | 'retried-then-unrelated'
  | 'model-unavailable'
  | 'api-key-model-unavailable'
  | 'non-model-400';

const fixtureKey = (variant: Variant) =>
  variant === 'api-key-quota'
    ? 'quota'
    : variant === 'api-key-model-unavailable'
      ? 'model-unavailable'
      : variant;

const loadCase = async (variant: Variant) => {
  const source = await readFile(join(fixtures, 'cases.json'), 'utf8');
  return interruptionFixturesSchema.parse(JSON.parse(source))[fixtureKey(variant)];
};

const trialStatus = (variant: Variant) =>
  variant === 'cancelled' ? 'cancelled' : variant.endsWith('completed') ? 'completed' : 'failed';

const authMethod = (variant: Variant): EvalAuthMethod =>
  variant === 'api-key-completed' ||
  variant === 'api-key-quota' ||
  variant === 'api-key-model-unavailable'
    ? 'api-key'
    : 'chatgpt-plan';

const executionIdFor = (variant: Variant) => `eval-interruption-${variant}`;

const loadConfig = async () => {
  const source = await readFile(
    join(import.meta.dirname, '../../../../../fixtures/local-eval-run/pass/eval.json'),
    'utf8',
  );
  return evalConfigSchema.parse({ evaluation_id: 'local-docker-pass', ...JSON.parse(source) });
};

const harbourTrialIds: Record<Variant, string> = {
  quota: '00000000-0000-4000-8000-000000000201',
  revoked: '00000000-0000-4000-8000-000000000202',
  cancelled: '00000000-0000-4000-8000-000000000203',
  'plan-completed': '00000000-0000-4000-8000-000000000204',
  'api-key-completed': '00000000-0000-4000-8000-000000000205',
  'api-key-quota': '00000000-0000-4000-8000-000000000206',
  unrelated: '00000000-0000-4000-8000-000000000207',
  'prose-only': '00000000-0000-4000-8000-000000000208',
  'retried-then-unrelated': '00000000-0000-4000-8000-000000000209',
  'model-unavailable': '00000000-0000-4000-8000-000000000210',
  'api-key-model-unavailable': '00000000-0000-4000-8000-000000000210',
  'non-model-400': '00000000-0000-4000-8000-000000000211',
};

const harbourTrialId = (variant: Variant) => harbourTrialIds[variant];

const writeTrial = async (
  root: string,
  executionId: string,
  variant: Variant,
  id = trialId,
): Promise<TrialRecord> => {
  const harborDirectory = join(root, 'evidence/harbor', `${id}__a1`);
  const agentDirectory = join(harborDirectory, 'steps/task/agent');
  const fixture = await loadCase(variant);
  if (!fixture) {
    throw new Error(`Missing ${variant} interruption fixture.`);
  }
  await mkdir(agentDirectory, { recursive: true });
  await writeFile(
    join(harborDirectory, 'result.json'),
    `${JSON.stringify(fixture.result, null, 2)}\n`,
  );
  await writeFile(
    join(agentDirectory, 'codex.txt'),
    fixture.codex.map((line) => `${line}\n`).join(''),
  );
  const trial = trialRecordSchema.parse({
    trial_id: id,
    execution_id: executionId,
    attempt: 1,
    scenario_id: scenarioId,
    coding_agent_index: 0,
    repetition: 1,
    status: trialStatus(variant),
    started_at: '2026-11-25T10:00:00.000Z',
    finished_at: '2026-11-25T10:00:30.000Z',
    harbor_trial_id: harbourTrialId(variant),
    harbor_directory: harborDirectory,
    observed_coding_agent_version: 'codex 0.164.0',
    ...(variant === 'cancelled'
      ? { reason: 'Evaluation was cancelled before the trial could finish.' }
      : {}),
  });
  await saveTrialRecord(root, trial);
  return trial;
};

const writeExecution = async (root: string, variant: Variant) => {
  const config = await loadConfig();
  const executionId = executionIdFor(variant);
  const trial = await writeTrial(root, executionId, variant);
  await saveRunRecord(
    join(root, 'execution.json'),
    runRecordSchema.parse({
      execution_id: executionId,
      evaluation_id: config.evaluation_id,
      status:
        variant === 'cancelled'
          ? 'cancelled'
          : variant.endsWith('completed')
            ? 'completed'
            : 'failed',
      created_at: '2026-11-25T10:00:00.000Z',
      finished_at: '2026-11-25T10:00:30.000Z',
      config,
      auth_method: authMethod(variant),
      grading_policy: 'independent-v1',
      candidate: preparedEvalCandidateSchema.parse({
        kind: 'cli',
        identity: { name: 'malm-local-fixture', version: '1.0.0' },
        inspection: { kind: 'cli', command: 'malm-local-fixture' },
        source: config.source,
        runtime: {
          kind: 'docker',
          image: 'malm-eval:test',
          image_id: `sha256:${'b'.repeat(64)}`,
          platform: 'linux/amd64',
          agent_installations: ['codex 0.164.0'],
          working_directory: '/workspace',
        },
        command: 'malm-local-fixture',
        args: [],
      }),
      harbor_directory: join(root, 'evidence/harbor'),
    }),
  );
  if (variant.endsWith('completed')) {
    await saveGrade(
      root,
      gradeSchema.parse({
        grade_id: '00000000-0000-4000-8000-000000000301',
        execution_id: executionId,
        trial_id: trialId,
        created_at: '2026-11-25T10:00:40.000Z',
        grader: { name: 'synthetic-checks', version: '1' },
        grading_policy: 'independent-v1',
        basis: {
          task_execution_id: harbourTrialId(variant),
          task_outcome: 'completed',
          evidence: null,
          checks: null,
        },
        checks: {
          requirements: config.scenarios[0]?.requirements ?? [],
          findings: [
            {
              requirement_id: 'fixture-output',
              verdict: 'pass',
              observation: { exit_code: 0, output: 'ok' },
              explanation: 'The recorded command completed successfully.',
              evidence: [{ path: 'evidence/harbor/result.json' }],
            },
          ],
        },
        reviews: [],
        limitations: [],
      }),
    );
  }
  return { config, executionId, trial };
};

const readVariant = async (variant: Variant) => {
  const root = await mkdtemp(join(tmpdir(), `malm-interruption-${variant}-`));
  try {
    const { config, executionId, trial } = await writeExecution(root, variant);
    const results = await readResults(config.evaluation_id, { execution_id: executionId }, root);
    return { root, results, executionId, trial };
  } catch (error) {
    await rm(root, { recursive: true, force: true });
    throw error;
  }
};

test.each(['api-key-quota', 'api-key-model-unavailable'] as const)(
  '%s failed trial keeps its provider failure and no interruption',
  async (variant) => {
    const { root, results } = await readVariant(variant);
    try {
      const execution = results.executions[0];
      const entry = execution?.trials[0];
      expect.assert(execution && entry);
      expect({
        auth_method: entry.auth_method,
        result: entry.result,
        interruption: entry.interruption,
        failure: execution.failure,
        summary: execution.summary,
      }).toStrictEqual({
        auth_method: authMethod(variant),
        result: 'error',
        interruption: null,
        failure: null,
        summary: {
          passed: 0,
          failed: 0,
          ungradable: 0,
          errors: 1,
          not_graded: 0,
          total: 1,
          graded: 0,
          pass_rate: null,
          coverage: 0,
        },
      });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  },
);

test('cancelled stays cancelled and ungraded without an interruption code', async () => {
  const { root, results } = await readVariant('cancelled');
  try {
    const execution = results.executions[0];
    const entry = execution?.trials[0];
    expect.assert(execution && entry);
    expect({
      status: execution.status,
      result: entry.result,
      execution_status: entry.trial.status,
      interruption: entry.interruption,
      summary: execution.summary,
    }).toStrictEqual({
      status: 'cancelled',
      result: 'not_graded',
      execution_status: 'cancelled',
      interruption: null,
      summary: {
        passed: 0,
        failed: 0,
        ungradable: 0,
        errors: 0,
        not_graded: 1,
        total: 1,
        graded: 0,
        pass_rate: null,
        coverage: 0,
      },
    });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test.each([['api-key-completed', 'api-key', 151, 262, 373, 1.2345]] as const)(
  '%s keeps its completed grade and measured usage',
  async (variant, method, input, output, cache, cost) => {
    const { root, results } = await readVariant(variant);
    try {
      const execution = results.executions[0];
      const entry = execution?.trials[0];
      expect.assert(execution && entry);
      expect({
        status: execution.status,
        auth_method: entry.auth_method,
        result: entry.result,
        interruption: entry.interruption,
        usage: 'steps' in entry.evidence.harbor ? entry.evidence.harbor.steps.task?.usage : null,
        summary: execution.summary,
      }).toStrictEqual({
        status: 'completed',
        auth_method: method,
        result: 'passed',
        interruption: null,
        usage: { input_tokens: input, output_tokens: output, cache_tokens: cache, cost_usd: cost },
        summary: {
          passed: 1,
          failed: 0,
          ungradable: 0,
          errors: 0,
          not_graded: 0,
          total: 1,
          graded: 1,
          pass_rate: 100,
          coverage: 100,
        },
      });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  },
);

test('a retained 0.4.0 api-key result artifact still parses', async () => {
  const artifact = evaluationResultsArtifactSchema.parse(
    JSON.parse(await readFile(retainedArtifact, 'utf8')),
  );
  expect({
    schema_version: artifact.schema_version,
    auth_method: artifact.execution.coding_agents[0]?.auth_method,
    trial_auth_method: artifact.execution.trials[0]?.auth_method,
    result: artifact.execution.trials[0]?.result,
    interruption: artifact.execution.trials[0]?.interruption,
  }).toStrictEqual({
    schema_version: '0.4.0',
    auth_method: 'api-key',
    trial_auth_method: 'api-key',
    result: 'passed',
    interruption: undefined,
  });
});
