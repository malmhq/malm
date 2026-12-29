import { v4 as randomUUID } from 'uuid';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, onTestFinished, test, vi } from 'vitest';
import { parseJson } from '@malm/contracts';
import {
  automaticReviewStateSchema,
  runRecordSchema,
  type EvalRequirement,
} from '@malm/eval-contracts';
import { createReviewFixture, writeReviewFixtureJson } from '../../review/review.fixture.ts';
import { createAutomaticReviewCoordinator } from '../../review/automatic/coordinate-run.ts';
import { readTrialRecords, saveTrialRecord } from '../../storage/trial-storage.ts';
import { readGradingEvidence } from '../../evidence/read-grade-evidence.ts';
import { gradeTrial } from '../grade-trial.ts';
import { gradeIndependentTrial } from './grade-independent-trial.ts';
import { frozenChecksSchema, gradedAttemptsSchema } from './frozen-checks.schema.ts';
import { selectSavedReviews } from '../review/select-reviews.ts';
import { executeReviews } from '../../review/review-saved-trials.ts';

/** Freeze a completed trial's checks through the automatic review queue, as the controller does. */
const freeze = async (
  requirements: EvalRequirement[] | undefined,
  writeEvidence: (harbor: string) => Promise<void>,
  expectations: Array<{ id: string; text: string }> = [],
) => {
  const home = await mkdtemp(join(tmpdir(), 'independent-freeze-'));
  vi.stubEnv('MALM_HOME', home);
  onTestFinished(async () => {
    vi.unstubAllEnvs();
    await rm(home, { recursive: true, force: true });
  });
  const fixture = await createReviewFixture(home);
  const config = structuredClone(fixture.config);
  const scenario = config.scenarios[0];
  expect.assert(scenario);
  scenario.expectations = expectations;
  scenario.requirements = requirements;
  const record = runRecordSchema.parse({
    ...fixture.run,
    config,
    grading_policy: 'independent-v1',
    status: 'running',
  });
  await writeReviewFixtureJson(fixture.directory, 'execution.json', record);
  const trial = (await readTrialRecords(fixture.directory))[0];
  expect.assert(trial?.harbor_directory);
  trial.harbor_trial_id = randomUUID();
  trial.status = 'completed';
  await saveTrialRecord(fixture.directory, trial);
  await writeEvidence(trial.harbor_directory);
  const coordinator = createAutomaticReviewCoordinator({
    run: { directory: fixture.directory, record },
    concurrency: 2,
    environment: { REVIEW_TEST_KEY: 'fixture-only' },
    capture: () => Promise.resolve(),
  });
  await coordinator.handleRequest(
    {
      event: 'task_evidence_ready',
      harbor_trial_id: trial.harbor_trial_id,
      timestamp: new Date().toISOString(),
      outcome: 'completed',
      step_result: { step_name: 'task' },
    },
    randomUUID(),
  );
  expect(await coordinator.settle()).toStrictEqual([]);
  const statePath = join(
    'judgments',
    trial.trial_id,
    'executions',
    trial.harbor_trial_id,
    'state.json',
  );
  const state = automaticReviewStateSchema.parse(
    parseJson(await readFile(join(fixture.directory, statePath), 'utf8')),
  );
  expect.assert(state.checks && state.snapshot);
  const body = await readFile(join(fixture.directory, state.checks.path), 'utf8');
  return {
    directory: fixture.directory,
    record,
    trial,
    statePath,
    state,
    raw: gradeTrial({
      executionId: record.execution_id,
      trialId: trial.trial_id,
      scenario,
      observations: await readGradingEvidence(fixture.directory, record, trial),
    }),
    body,
    frozen: frozenChecksSchema.parse(parseJson(body)),
    manifest: await readFile(join(fixture.directory, state.snapshot.path, 'manifest.json'), 'utf8'),
  };
};

test('frozen checks preserve input, output and correlation truth through redaction', async () => {
  const { raw, body, frozen, manifest } = await freeze(
    [
      {
        id: 'first-page',
        kind: 'mcp',
        match: {
          tool: 'list',
          arguments: [{ kind: 'equals', path: ['next_token'], value: 'page-one-cursor' }],
        },
        expect: {
          success: true,
          output: [{ kind: 'equals', path: ['next_token'], value: 'page-two-cursor' }],
        },
      },
      {
        id: 'next-page',
        kind: 'mcp',
        match: {
          tool: 'continue',
          arguments: [
            {
              kind: 'same-as',
              path: ['next_token'],
              requirement_id: 'first-page',
              from: 'output',
              from_path: ['next_token'],
            },
          ],
        },
        expect: { success: true },
      },
      {
        id: 'wrong-correlation',
        kind: 'mcp',
        match: {
          tool: 'wrong',
          arguments: [
            {
              kind: 'same-as',
              path: ['next_token'],
              requirement_id: 'first-page',
              from: 'output',
              from_path: ['next_token'],
            },
          ],
        },
        expect: { success: true },
      },
      {
        id: 'wrong-output',
        kind: 'mcp',
        match: { tool: 'continue' },
        expect: { output: [{ kind: 'equals', path: ['status'], value: 'paid' }] },
      },
    ],
    (harbor) =>
      writeReviewFixtureJson(harbor, 'steps/task/agent/trajectory.json', {
        schema_version: 'ATIF-v1.5',
        session_id: 'redaction-truth',
        steps: ['list', 'continue', 'wrong'].map((tool, index) => ({
          step_id: index,
          source: 'agent',
          tool_calls: [
            {
              tool_call_id: tool,
              function_name: `mcp__invoices__${tool}`,
              arguments: {
                next_token: ['page-one-cursor', 'page-two-cursor', 'wrong-cursor'][index],
              },
            },
          ],
          observation: {
            results: [
              {
                source_call_id: tool,
                extra: {
                  tool_result_metadata: {
                    raw_tool_result: {
                      content: JSON.stringify({ next_token: 'page-two-cursor', status: 'unpaid' }),
                      is_error: false,
                    },
                  },
                },
              },
            ],
          },
        })),
      }),
  );
  const expected = ['pass', 'pass', 'fail', 'fail'];
  expect(raw.grade.checks.findings.map((entry) => entry.verdict)).toStrictEqual(expected);
  expect(frozen.checks.findings.map((entry) => entry.verdict)).toStrictEqual(expected);
  expect.assert(body.includes('[REDACTED]'));
  expect.assert(!body.includes('"next_token": "page-two-cursor"'));
  expect.assert(manifest.includes('"original_sha256"'));
});

test('a scenario with only expectations grades from its frozen checks', async () => {
  const { directory, record, trial } = await freeze(undefined, () => Promise.resolve(), [
    { id: 'answers', text: 'The invoice answer names the overdue invoices.' },
  ]);
  const graded = await gradeIndependentTrial(directory, record, trial);
  expect({
    frozenChecks: graded.grade.basis?.checks !== null,
    invalidChecks: graded.grade.limitations.includes(
      'Frozen deterministic checks could not be validated.',
    ),
  }).toStrictEqual({ frozenChecks: true, invalidChecks: false });
});

test('an errored review says why, and keeps the plain sentence without its attempt file', async () => {
  const { directory, record, trial, statePath, state } = await freeze(
    undefined,
    () => Promise.resolve(),
    [{ id: 'answers', text: 'The invoice answer names the overdue invoices.' }],
  );
  await writeReviewFixtureJson(directory, 'execution.json', { ...record, status: 'completed' });
  const { attempts } = await executeReviews(
    await selectSavedReviews(record.execution_id, {
      trials: [trial.trial_id],
    }),
    {
      environment: { REVIEW_TEST_KEY: 'fixture-only' },
      runtime: { image_id: 'controlled', client_version: 'test', rewardkit_version: '0.2.3' },
      execute: () =>
        Promise.resolve({
          status: 'error' as const,
          output: '',
          usage: {},
          logs: [],
          error: 'No sandbox left for key fixture-only.',
        }),
    },
  );
  const [attempt] = attempts;
  expect.assert(attempt);
  await writeReviewFixtureJson(directory, statePath, {
    ...state,
    reviews: state.reviews.map((review) => ({
      ...review,
      status: 'error',
      path: attempt.path,
      attempt_id: attempt.attempt_id,
    })),
  });
  const plain =
    'No valid independent review is available for this execution. Self-review was not substituted.';
  const explain = async () =>
    (await gradeIndependentTrial(directory, record, trial)).grade.reviews.map(
      (review) => review.explanation,
    );
  expect(await explain()).toStrictEqual([`${plain} Cause: No sandbox left for key [REDACTED].`]);
  await rm(join(directory, attempt.path));
  expect(await explain()).toStrictEqual([plain]);
});

test('freezing checks redacts findings without rewriting requirement values', async () => {
  const { raw, frozen } = await freeze(
    [
      {
        id: 'known-value',
        kind: 'mcp',
        match: {
          tool: 'list',
          arguments: [{ kind: 'equals', path: ['query'], value: 'fixture-only' }],
        },
        expect: { success: true },
      },
    ],
    (harbor) =>
      writeReviewFixtureJson(harbor, 'steps/task/agent/trajectory.json', {
        schema_version: 'ATIF-v1.5',
        session_id: 'requirement-redaction',
        steps: [
          {
            step_id: 0,
            source: 'agent',
            tool_calls: [
              {
                tool_call_id: 'list',
                function_name: 'mcp__invoices__list',
                arguments: { query: 'fixture-only' },
              },
            ],
            observation: {
              results: [
                {
                  source_call_id: 'list',
                  extra: {
                    tool_result_metadata: {
                      raw_tool_result: {
                        content: JSON.stringify({ status: 'ok', credential: 'fixture-only' }),
                        is_error: false,
                      },
                    },
                  },
                },
              ],
            },
          },
        ],
      }),
  );
  expect(raw.grade.checks.findings.map((entry) => entry.verdict)).toStrictEqual(['pass']);
  expect(frozen.checks.requirements).toStrictEqual(raw.grade.checks.requirements);
  const findings = JSON.stringify(frozen.checks.findings);
  expect({
    redacted: findings.includes('[REDACTED]'),
    leaked: findings.includes('fixture-only'),
  }).toStrictEqual({ redacted: true, leaked: false });
});

test('calls that print a lot keep the grade under the retained-metadata limit', async () => {
  const outputs = ['first', 'found', 'last'].map(
    (word) => `${word} ${'row 12 ok, '.repeat(64_000)}`,
  );
  const { directory, record, trial, frozen, body } = await freeze(
    [
      {
        id: 'searched',
        kind: 'mcp',
        match: { tool: 'search' },
        expect: { output_contains: ['found'] },
      },
    ],
    (harbor) =>
      writeReviewFixtureJson(harbor, 'steps/task/agent/trajectory.json', {
        schema_version: 'ATIF-v1.5',
        session_id: 'large-outputs',
        steps: outputs.map((content, index) => ({
          step_id: index,
          source: 'agent',
          tool_calls: [
            {
              tool_call_id: `call-${String(index)}`,
              function_name: 'mcp__invoices__search',
              arguments: {},
            },
          ],
          observation: {
            results: [
              {
                source_call_id: `call-${String(index)}`,
                extra: {
                  tool_result_metadata: { raw_tool_result: { content, is_error: false } },
                },
              },
            ],
          },
        })),
      }),
  );
  const graded = await gradeIndependentTrial(directory, record, trial);
  expect({
    verdicts: graded.grade.checks.findings.map((entry) => entry.verdict),
    attempts: gradedAttemptsSchema
      .parse(frozen.checks.findings[0]?.observation)
      .attempts.map(({ verdict, observation }) => ({ verdict, output: observation.output })),
    withinLimit: Buffer.byteLength(body) < 1024 ** 2,
  }).toStrictEqual({
    verdicts: ['pass'],
    attempts: [
      { verdict: 'fail', output: undefined },
      {
        verdict: 'pass',
        output: `${outputs[1]?.slice(0, 2000) ?? ''}\n[Cut here. The full output is in the retained trace.]`,
      },
      { verdict: 'fail', output: undefined },
    ],
    withinLimit: true,
  });
});

const workspace = {
  source: '/workspace',
  destination: 'artifacts/workspace',
  type: 'directory',
  status: 'ok',
  service: null,
};

/** Freeze one required file for a trial whose agent left the working directory empty. */
const freezeEmptyWorkspace = async (collection: object[]) => {
  const { frozen } = await freeze(
    [
      {
        id: 'report',
        kind: 'file',
        path: 'providers.md',
        expect: { exists: true, nonempty: true },
      },
    ],
    async (harbor) => {
      await writeReviewFixtureJson(harbor, 'steps/task/artifacts/manifest.json', collection);
      await mkdir(join(harbor, 'steps/task/artifacts/workspace'), { recursive: true });
    },
  );
  const [finding] = frozen.checks.findings;
  expect.assert(finding);
  return { observation: finding.observation, verdict: finding.verdict };
};

test('a required file in a collected but empty workspace grades fail', async () => {
  expect(await freezeEmptyWorkspace([workspace])).toStrictEqual({
    observation: {
      path: 'providers.md',
      exists: false,
      bytes: null,
      sha256: null,
      assertions: [
        {
          verdict: 'fail',
          explanation: 'File exists: expected true, recorded false.',
          description: 'providers.md exists',
        },
        {
          verdict: 'fail',
          explanation: 'File nonempty: expected true, but the file is absent.',
          description: 'providers.md is nonempty',
        },
      ],
    },
    verdict: 'fail',
  });
});

test.each<[string, object[]]>([
  ['the workspace collection failed', [{ ...workspace, status: 'failed' }]],
  ['the workspace collection was skipped', [{ ...workspace, status: 'skipped' }]],
  ['the workspace was not collected', []],
])('an empty workspace copy stays unknown when %s', async (_name, collection) => {
  expect(await freezeEmptyWorkspace(collection)).toStrictEqual({
    observation: {
      path: 'providers.md',
      exists: null,
      bytes: null,
      sha256: null,
      assertions: [
        {
          verdict: 'ungradable',
          explanation: 'File exists is unknown; missing collection does not prove absence.',
          description: 'providers.md exists',
        },
        {
          verdict: 'ungradable',
          explanation: 'File nonempty is unknown; missing collection does not prove absence.',
          description: 'providers.md is nonempty',
        },
      ],
    },
    verdict: 'ungradable',
  });
});
