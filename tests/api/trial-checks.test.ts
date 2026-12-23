import { Readable } from 'node:stream';
import { objectChunkSchema } from '@malm/contracts';
import {
  evalRequirementsSchema,
  executionResultsResponseSchema,
  TRIAL_CHECK_TEXT_MAX_CHARS,
} from '@malm/eval-contracts';
import { createObjectStore } from '@malm/object-storage';
import { expect, test, vi } from 'vitest';
import { unusedBuiltIn } from '../../apps/api/src/auth/built-in/unused.fixture.ts';
import { openDatabase } from '../../apps/api/src/database/connection.ts';
import { finishCopies } from '../../apps/api/src/evals/publication/runtime/copy.ts';
import { buildServers } from '../../apps/api/src/server.ts';
import type { GradingObservations } from '../../apps/evals/src/evidence/observations.schema.ts';
import { gradeTrial } from '../../apps/evals/src/grading/grade-trial.ts';
import { toEvaluationResultsArtifact } from '../../apps/evals/src/results/artifacts/evaluation/evaluation-results.ts';
import { evaluationResults } from '../../apps/evals/src/results/artifacts/evaluation/evaluation-results.fixture.ts';
import { toEvaluationTraceArtifact } from '../../apps/evals/src/results/artifacts/evaluation/evaluation-trace.ts';

const mocks = vi.hoisted(() => ({
  checkRuntimeRole: vi.fn(),
  inOrganization: vi.fn(),
  readControllerExecutionResultRow: vi.fn(),
  readControllerExecutionCheckpoint: vi.fn(),
  readExecutionEvaluationId: vi.fn(),
}));

vi.mock('../../apps/api/src/database/client.ts', () => ({
  checkRuntimeRole: mocks.checkRuntimeRole,
  inOrganization: mocks.inOrganization,
  inOrganizationWrite: mocks.inOrganization,
}));
vi.mock('../../apps/api/src/evals/results/controller-execution.ts', async (importOriginal) => ({
  ...(await importOriginal()),
  readControllerExecutionResultRow: mocks.readControllerExecutionResultRow,
  readControllerExecutionCheckpoint: mocks.readControllerExecutionCheckpoint,
}));
vi.mock('../../apps/api/src/evals/executions/records.ts', async (importOriginal) => ({
  ...(await importOriginal()),
  readExecutionEvaluationId: mocks.readExecutionEvaluationId,
}));

const org = '20000000-0000-4000-8000-000000000001';
const execution = '20000000-0000-4000-8000-000000000003';
const secret = 'hunter2-known-secret';
const evidence = [{ path: 'evidence/trajectory.json' }];

const requirements = evalRequirementsSchema.parse([
  {
    id: 'list-items',
    description: 'Lists the items.',
    kind: 'cli',
    match: { any_of: [{ prefix: ['inventory', 'list'] }] },
    expect: { exit_code: 0, output_contains: ['alpha', 'omega'] },
  },
  {
    id: 'shared-id',
    kind: 'mcp',
    match: { tool: 'search' },
    expect: { success: true },
  },
  {
    id: 'own-id',
    kind: 'mcp',
    match: { tool: 'read' },
    expect: { success: true },
  },
]);

// The secret straddles the cut, so cutting before redacting would leak its first half.
const output = `alpha ${'x'.repeat(TRIAL_CHECK_TEXT_MAX_CHARS - 16)} ${secret} ${'y'.repeat(100)}`;
const command = ['inventory', 'list', '--api-key', 'abc123'];

const toolCall = (id: string, tool: string) => ({
  id,
  server: 'inventory',
  tool,
  arguments: { token: 'abc123' },
  output: null,
  output_complete: true,
  json_valid: null,
  success: true,
  evidence,
});

const observations: GradingObservations = {
  shell: [],
  cli: [
    {
      id: 'shell-1:0',
      source: 'shell',
      shell_call_id: 'shell-1',
      source_start: 0,
      source_end: 1,
      command,
      arguments: null,
      output,
      text_output: output,
      output_complete: true,
      json_valid: false,
      execution: { status: 'known' },
      exit_attribution: { status: 'known' },
      output_attribution: { status: 'known' },
      exit_code: 0,
      evidence,
    },
  ],
  mcp: [
    toolCall('session-a:item-1', 'search'),
    toolCall('session-b:item-1', 'search'),
    toolCall('session-a:item-2', 'read'),
  ],
  files: [],
  call_coverage: 'complete',
  call_count_evidence: evidence,
  limitations: [],
};

const trialIds = ['scenario-0-agent-0-repeat-1', 'scenario-0-agent-0-repeat-2'];

const trace = (trialId: string) =>
  toEvaluationTraceArtifact(
    {
      schema_version: 'ATIF-v1.6',
      session_id: 'session',
      steps: ['shell-1', 'item-1', 'item-2'].map((id, index) => ({
        step_id: index + 2,
        source: 'agent' as const,
        tool_calls: [{ tool_call_id: id, function_name: 'run', arguments: {} }],
      })),
    },
    {
      generatedAt: '2026-12-01T00:00:00.000Z',
      evaluationId: 'inventory-cli-workflows',
      executionId: 'eval-test',
      trialId,
      scenarioId: 'list-items',
    },
  );

/** Two repetitions of one cell, graded and written the way a run writes results.json. */
const storedResults = () => {
  const results = evaluationResults();
  const [run] = results.executions;
  const [first] = run?.trials ?? [];
  if (!run || !first) {
    throw new TypeError('The fixture has one trial.');
  }
  run.trials = trialIds.map((trialId, index) => {
    const scenario = { ...first.scenario, requirements };
    const { grade } = gradeTrial({
      executionId: 'eval-test',
      trialId,
      scenario,
      observations,
    });
    return {
      ...first,
      trial: { ...first.trial, trial_id: trialId, repetition: index + 1 },
      scenario,
      grade,
    };
  });
  return toEvaluationResultsArtifact(results, '2026-12-01T00:00:00.000Z', {
    secrets: [secret],
    traces: trialIds.map(trace),
  });
};

/** Reads the stored results as a member, then makes the public copy of the same run. */
const serveAndCopy = async (artifact: ReturnType<typeof storedResults>) => {
  const json = Buffer.from(JSON.stringify(artifact));
  const files = [
    { path: 'report.html', bytes: 1, sha256: 'a'.repeat(64) },
    { path: 'results.json', bytes: json.length, sha256: 'b'.repeat(64) },
  ];
  const pool = openDatabase('postgresql://unused:unused@127.0.0.1:1/unused');
  const store = createObjectStore({
    endpoint: 'http://127.0.0.1:9000',
    region: 'fixture',
    accessKeyId: 'fixture',
    secretAccessKey: 'fixture',
  });
  vi.spyOn(store, 'readVerified').mockImplementation(() => Promise.resolve(Readable.from([json])));
  const copied: Buffer[] = [];
  vi.spyOn(store, 'replace').mockImplementation(async (ref, source) => {
    for await (const chunk of source) {
      copied.push(Buffer.from(objectChunkSchema.parse(chunk)));
    }
    return ref;
  });
  mocks.inOrganization.mockImplementation(
    (
      _pool: unknown,
      _principal: unknown,
      work: (client: { execute: () => void }, tenant: unknown) => unknown,
    ) => work({ execute: vi.fn().mockResolvedValue({ rows: [] }) }, { id: org, status: 'active' }),
  );
  mocks.readExecutionEvaluationId.mockResolvedValue('20000000-0000-4000-8000-000000000002');
  mocks.readControllerExecutionResultRow.mockResolvedValue({
    prefix: 'saved',
    ref: { sha256: 'c'.repeat(64) },
    scenarios: [{ ...evaluationResults().executions[0]?.trials[0]?.scenario, requirements }],
  });
  mocks.readControllerExecutionCheckpoint.mockResolvedValue({ redaction_checked: true, files });
  const servers = await buildServers({
    ...unusedBuiltIn,
    pool,
    verifyBuiltInApiKey: () =>
      Promise.resolve({ actor: { kind: 'api-key', id: 'member' }, org_id: org }),
    storage: { store, bucket: 'executions' },
    publicationBucket: 'copies',
  });

  const response = await servers.publicApi.inject({
    method: 'GET',
    url: `/v1/orgs/${org}/executions/${execution}/results`,
    headers: { authorization: 'Bearer malm_member' },
  });
  await finishCopies(
    { apiPool: pool, store, privateBucket: 'executions', publicationBucket: 'copies' },
    [{ org_id: org, evaluation_id: org, execution_id: execution, request_id: org }],
  );
  await Promise.all([servers.publicApi.close(), servers.privateApi.close()]);
  await servers.telemetry.shutdown();
  await pool.$client.end();
  return { response, copy: Buffer.concat(copied).toString('utf8') };
};

test('check details travel from grading to the member response and stay out of the public copy', async () => {
  const artifact = storedResults();
  const { response, copy } = await serveAndCopy(artifact);

  expect(response.statusCode).toBe(200);
  const [trial] = executionResultsResponseSchema.parse(response.json()).execution.trials;
  const checks = trial?.checks ?? [];
  expect(
    checks.map(({ id, kind, description, verdict, details }) => ({
      id,
      kind,
      description,
      verdict,
      assertions: details?.assertions.map(({ description, verdict }) => [description, verdict]),
      attempt: details?.attempt,
      step: details?.trace_step_id,
      repetitions: details?.repetitions,
    })),
  ).toStrictEqual([
    {
      id: 'list-items',
      kind: 'requirement',
      description: 'Lists the items.',
      verdict: 'failed',
      // The output assertions come first, then the exit code.
      assertions: [
        ['output contains "alpha"', 'passed'],
        ['output contains "omega"', 'failed'],
        ['exit code 0', 'passed'],
      ],
      attempt: { number: 1, total: 1 },
      step: 2,
      repetitions: [1, 2],
    },
    {
      id: 'shared-id',
      kind: 'requirement',
      description: null,
      verdict: 'passed',
      assertions: [['tool call succeeds', 'passed']],
      attempt: { number: 1, total: 2 },
      // Two recorded calls share `item-1`, so no step is certain.
      step: undefined,
      repetitions: undefined,
    },
    {
      id: 'own-id',
      kind: 'requirement',
      description: null,
      verdict: 'passed',
      assertions: [['tool call succeeds', 'passed']],
      attempt: { number: 1, total: 1 },
      step: 4,
      repetitions: undefined,
    },
    {
      id: 'answer-complete',
      kind: 'expectation',
      description: 'The answer covers the requested scope.',
      verdict: 'pending',
      assertions: undefined,
      attempt: undefined,
      step: undefined,
      repetitions: undefined,
    },
  ]);
  const [listed] = checks;
  expect.assert(listed?.details?.command && listed.details.evidence);
  expect(listed.details.command).toContain('inventory list');
  expect(listed.details.evidence.truncated).toBe(true);
  expect(response.body).not.toContain('hunter');
  expect(response.body).not.toContain('abc123');
  expect(copy).toContain('list-items');
  expect(copy).not.toContain('"details"');
  expect(copy).not.toContain('xxxxxxxx');
});
