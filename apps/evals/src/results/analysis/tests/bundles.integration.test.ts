import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { expect, test, vi } from 'vitest';
import { createReviewFixture } from '../../../review/review.fixture.ts';
import { readResults } from '../../read-results.ts';
import { toEvaluationResultsArtifact } from '../../artifacts/evaluation/evaluation-results.ts';
import { prepareTraceArtifacts } from '../../artifacts/evaluation/prepare-trace-artifacts.ts';
import { prepareBundleAnalysis } from '../bundles/prepare.ts';
import { analyzeBundleEvidence } from '../bundles/analyze.ts';
import { executeProviderReview } from '../../../execution/review/provider/execute.ts';
import { savedAnalysisSchema } from '@malm/eval-contracts';
import { isJsonObject, type JsonValue } from '@malm/contracts';

/** OpenAI's strict structured output refuses any object that does not require every property. */
const expectStrictObjects = (schema: unknown) => {
  JSON.stringify(schema, (_key, node: JsonValue) => {
    if (isJsonObject(node) && node['properties'] && isJsonObject(node['properties'])) {
      expect(node).toMatchObject({
        required: Object.keys(node['properties']),
        additionalProperties: false,
      });
    }
    return node;
  });
};

/** A Codex analyst gets a strict schema, so it answers null for what it leaves out. */
const expectStrictCodexAnalysis = async (
  prepared: Awaited<ReturnType<typeof prepareBundleAnalysis>>,
  evidenceId: string,
  output: string,
) => {
  const result = await analyzeBundleEvidence(
    prepared,
    {
      harness: 'codex',
      model: 'openai/fixture-model',
      host: 'openai' as const,
      auth: { kind: 'api-key', key_env: 'TEST_KEY' },
    },
    {
      credential: 'fixture-secret',
      outputDirectory: output,
      prepareRuntime: () =>
        Promise.resolve({
          image_id: 'fixture',
          client_version: 'fixture',
          rewardkit_version: '0.2.3',
        }),
      execute: (job) => {
        expectStrictObjects(job.schema);
        return Promise.resolve({
          status: 'completed',
          output: JSON.stringify({
            findings: [
              {
                id: 'f1',
                title: 'Invoice lookup returned account data',
                observation: 'The invoices.list tool returned invoice data.',
                significance: 'The agent had data for the requested account.',
                support: 'interaction',
                attribution: 'interface',
                trial_ids: [],
                evidence_ids: [evidenceId],
                fact_ids: [],
                pattern_ids: ['lookup'],
                measurement_ids: null,
                limitations: [],
              },
            ],
            recommendations: [],
            patterns: [
              {
                id: 'lookup',
                field: 'tool_name',
                match: 'invoices.list',
                execution_ids: null,
                scenario_ids: null,
              },
            ],
          }),
          error: null,
          usage: {},
          logs: [],
        });
      },
    },
  );
  expect(result.status).toStrictEqual('completed');
  const saved = savedAnalysisSchema.parse(
    JSON.parse(await readFile(join(output, 'analysis.json'), 'utf8')),
  );
  expect(saved.output?.patterns).toStrictEqual([
    { id: 'lookup', field: 'tool_name', match: 'invoices.list' },
  ]);
};

/** The helper's answer when the provider refuses a sandbox, as execute.py writes it. */
const refusingHelper = `#!/bin/sh
cat >/dev/null
echo '{"error":"Your plan has no VM left.","code":"SANDBOX_PROVIDER_QUOTA_EXCEEDED"}' >&2
exit 1
`;

/** A refused sandbox ends the analysis with the provider's reason, and nothing to recover. */
const expectProviderRefusalShown = async (
  prepared: Awaited<ReturnType<typeof prepareBundleAnalysis>>,
  root: string,
) => {
  const python = join(root, 'refusing-helper');
  await writeFile(python, refusingHelper, { mode: 0o700 });
  const output = join(root, 'refused');
  const result = await analyzeBundleEvidence(
    prepared,
    {
      harness: 'claude',
      model: 'anthropic/fixture-model',
      host: 'anthropic' as const,
      auth: { kind: 'api-key', key_env: 'TEST_KEY' },
    },
    {
      credential: 'fixture-secret',
      outputDirectory: output,
      prepareRuntime: () =>
        Promise.resolve({
          image_id: 'fixture',
          client_version: 'fixture',
          rewardkit_version: '0.2.3',
        }),
      execute: (job) =>
        executeProviderReview(job, {
          directory: join(root, 'provider'),
          python,
          provider: {
            protocol: 'controller_provider_review_v1',
            provider: 'e2b',
            sandbox_timeout_sec: 60,
            labels: {},
            key_file: join(root, 'key'),
            session_id: '00000000-0000-4000-8000-000000000001',
          },
        }),
    },
  );
  expect({ status: result.status, recovery: result.recovery_required }).toStrictEqual({
    status: 'error',
    recovery: false,
  });
  const saved = savedAnalysisSchema.parse(
    JSON.parse(await readFile(join(output, 'analysis.json'), 'utf8')),
  );
  expect(saved.message).toStrictEqual(
    'The analyst did not finish. Cause: SANDBOX_PROVIDER_QUOTA_EXCEEDED: Your plan has no VM left. Free capacity or upgrade the sandbox provider plan, then run it again.',
  );
};

test('comparison namespaces colliding trial IDs, preserves source bytes and original verdicts, and saves checked counts', async () => {
  const root = await mkdtemp(join(tmpdir(), 'malm-analysis-bundles-'));
  vi.stubEnv('MALM_HOME', join(root, 'home'));
  try {
    const fixture = await createReviewFixture(join(root, 'home'));
    const results = await readResults(fixture.config.evaluation_id, {
      execution_id: fixture.executionId,
    });
    const traces = await prepareTraceArtifacts(results, '2026-10-30T00:00:00Z', { complete: true });
    const paths = new Map(traces.map((item) => [item.trace.trial_id, item.path]));
    const artifact = toEvaluationResultsArtifact(results, '2026-10-30T00:00:00Z', {
      tracePaths: paths,
    });
    const directories = [];
    const sources = [];
    for (const suffix of ['a', 'b']) {
      const directory = join(root, suffix);
      directories.push(directory);
      await mkdir(join(directory, 'traces'), { recursive: true });
      const execution = {
        ...artifact.execution,
        execution_id: `eval-fixture-${suffix}`,
        trials: artifact.execution.trials.map((trial, index) =>
          suffix === 'b' && index === 0
            ? {
                ...trial,
                reviews: [
                  {
                    expectation_id: 'legacy-claim',
                    grade: 'passed',
                    explanation: 'The agent reported success. canary-bundle-token',
                    supporting_interaction: null,
                    attribution: 'agent_self_review',
                  },
                ],
              }
            : trial,
        ),
      };
      const text = JSON.stringify({
        ...artifact,
        schema_version: '0.4.0',
        execution: execution,
      });
      sources.push(text);
      await writeFile(join(directory, 'results.json'), text);
      for (const trace of traces) {
        await writeFile(
          join(directory, trace.path),
          JSON.stringify({ ...trace.trace, execution_id: execution.execution_id }),
        );
      }
    }
    const prepared = await prepareBundleAnalysis(directories, ['canary-bundle-token']);
    const shortSecret = await prepareBundleAnalysis(directories, ['1', 'canary-bundle-token']);
    expect({
      created: shortSecret.packet.source.created_at,
      tracePaths: shortSecret.packet.source.trials.map((trial) => trial.trace),
      trialIds: shortSecret.packet.observations.map((item) => item.trace?.trial_id),
      facts: shortSecret.packet.facts,
    }).toStrictEqual({
      created: artifact.execution.created_at,
      tracePaths: artifact.execution.trials.map((trial) => trial.trace),
      trialIds: [...traces, ...traces].map((item) => item.trace.trial_id),
      facts: prepared.packet.facts,
    });
    expect(prepared.files.some((file) => file.text.includes('canary-bundle-token'))).toStrictEqual(
      false,
    );
    expect(
      prepared.packet.evidence
        .filter((item) => item.locator === 'legacy-claim')
        .map((item) => ({ kind: item.kind, support: item.support })),
    ).toStrictEqual([{ kind: 'feedback', support: 'agent_reported' }]);
    expect({
      trials: prepared.packet.trial_ids.length,
      unique: new Set(prepared.packet.trial_ids).size,
      sources: prepared.packet.sources.length,
    }).toStrictEqual({ trials: 12, unique: 12, sources: 2 });
    const evidence = prepared.packet.evidence.find((item) => item.kind === 'trace');
    expect.assert(evidence);
    const output = join(root, 'review');
    const result = await analyzeBundleEvidence(
      prepared,
      {
        harness: 'claude',
        model: 'anthropic/fixture-model',
        host: 'anthropic' as const,
        auth: { kind: 'api-key', key_env: 'TEST_KEY' },
      },
      {
        credential: 'fixture-secret',
        outputDirectory: output,
        prepareRuntime: () =>
          Promise.resolve({
            image_id: 'fixture',
            client_version: 'fixture',
            rewardkit_version: '0.2.3',
          }),
        execute: () =>
          Promise.resolve({
            status: 'completed',
            output: JSON.stringify({
              findings: [
                {
                  id: 'f1',
                  title: 'Invoice lookup returned account data',
                  observation: 'The invoices.list tool returned invoice data.',
                  significance: 'The agent had data for the requested account.',
                  support: 'interaction',
                  attribution: 'interface',
                  trial_ids: [],
                  evidence_ids: [evidence.id],
                  fact_ids: [],
                  pattern_ids: ['lookup'],
                  limitations: [],
                },
              ],
              recommendations: [],
              patterns: [{ id: 'lookup', field: 'tool_name', match: 'invoices.list' }],
            }),
            error: null,
            usage: {},
            logs: [],
          }),
      },
    );
    expect(result.status).toStrictEqual('completed');
    const saved = savedAnalysisSchema.parse(
      JSON.parse(await readFile(join(output, 'analysis.json'), 'utf8')),
    );
    expect(
      saved.measurements
        ?.filter((item) => item.kind === 'pattern')
        .map((item) => ({ count: item.value, total: item.total_trials })),
    ).toStrictEqual([
      { count: 6, total: 6 },
      { count: 6, total: 6 },
    ]);
    expect.assert(
      (await readFile(join(output, 'report.html'), 'utf8')).includes('not a controlled experiment'),
    );
    expect(
      await Promise.all(
        directories.map((directory) => readFile(join(directory, 'results.json'), 'utf8')),
      ),
    ).toStrictEqual(sources);
    await expectStrictCodexAnalysis(prepared, evidence.id, join(root, 'codex'));
    await expectProviderRefusalShown(prepared, root);
    await expect(
      analyzeBundleEvidence(
        prepared,
        {
          harness: 'claude',
          model: 'anthropic/fixture-model',
          host: 'anthropic' as const,
          auth: { kind: 'api-key', key_env: 'TEST_KEY' },
        },
        { credential: 'fixture-secret', outputDirectory: output },
      ),
    ).rejects.toThrow(/EEXIST/u);
    await expect(
      prepareBundleAnalysis([directories[0] ?? '', directories[0] ?? '']),
    ).rejects.toThrow(/selected twice/u);
  } finally {
    vi.unstubAllEnvs();
    await rm(root, { recursive: true, force: true });
  }
});

test('historical exports preserve unknown attempt numbers and original source versions', async () => {
  const root = await mkdtemp(join(tmpdir(), 'malm-historical-analysis-'));
  vi.stubEnv('MALM_HOME', join(root, 'home'));
  try {
    const fixture = await createReviewFixture(join(root, 'home'));
    const results = await readResults(fixture.config.evaluation_id, {
      execution_id: fixture.executionId,
    });
    const traces = await prepareTraceArtifacts(results, '2026-10-30T00:00:00Z');
    const artifact = toEvaluationResultsArtifact(results, '2026-10-30T00:00:00Z', {
      tracePaths: new Map(traces.map((trace) => [trace.trace.trial_id, trace.path])),
    });
    const { execution_id, ...execution } = artifact.execution;
    const directory = join(root, 'historical');
    await mkdir(join(directory, 'traces'), { recursive: true });
    await writeFile(
      join(directory, 'results.json'),
      JSON.stringify({
        schema_version: '0.3.0',
        evaluation_id: artifact.evaluation_id,
        run: {
          ...execution,
          run_id: execution_id,
          trials: execution.trials.map((trial) => ({ ...trial, attempt: undefined })),
        },
      }),
    );
    for (const item of traces) {
      await writeFile(
        join(directory, item.path),
        JSON.stringify({
          ...item.trace,
          execution_id: undefined,
          attempt: undefined,
          schema_version: '0.1.0',
          run_id: item.trace.execution_id,
        }),
      );
    }
    const prepared = await prepareBundleAnalysis([directory]);
    expect({
      ids: [...new Set(prepared.packet.observations.map((item) => item.execution_id))],
      attempts: [...new Set(prepared.packet.observations.map((item) => item.source_attempt))],
      traceAttempts: [...new Set(prepared.packet.observations.map((item) => item.trace?.attempt))],
      originalVersion: prepared.packet.sources.every((source) =>
        source.grading_policy.includes('0.3.0'),
      ),
    }).toStrictEqual({
      ids: [execution_id],
      attempts: [null],
      traceAttempts: [null],
      originalVersion: true,
    });
  } finally {
    vi.unstubAllEnvs();
    await rm(root, { recursive: true });
  }
});

test('a failed analyst saves its redacted cause in the analysis message', async () => {
  const root = await mkdtemp(join(tmpdir(), 'malm-failed-analysis-'));
  vi.stubEnv('MALM_HOME', join(root, 'home'));
  try {
    const fixture = await createReviewFixture(join(root, 'home'));
    const results = await readResults(fixture.config.evaluation_id, {
      execution_id: fixture.executionId,
    });
    const traces = await prepareTraceArtifacts(results, '2026-10-30T00:00:00Z', { complete: true });
    const artifact = toEvaluationResultsArtifact(results, '2026-10-30T00:00:00Z', {
      tracePaths: new Map(traces.map((item) => [item.trace.trial_id, item.path])),
    });
    const directory = join(root, 'source');
    await mkdir(join(directory, 'traces'), { recursive: true });
    await writeFile(
      join(directory, 'results.json'),
      JSON.stringify({ ...artifact, schema_version: '0.4.0' }),
    );
    for (const trace of traces) {
      await writeFile(join(directory, trace.path), JSON.stringify(trace.trace));
    }
    const output = join(root, 'review');
    const result = await analyzeBundleEvidence(
      await prepareBundleAnalysis([directory]),
      {
        harness: 'claude',
        model: 'anthropic/fixture-model',
        host: 'anthropic' as const,
        auth: { kind: 'api-key', key_env: 'TEST_KEY' },
      },
      {
        credential: 'fixture-secret',
        outputDirectory: output,
        prepareRuntime: () => Promise.reject(new Error('Docker image pull failed: fixture-secret')),
      },
    );
    expect(result.status).toStrictEqual('error');
    const saved = savedAnalysisSchema.parse(
      JSON.parse(await readFile(join(output, 'analysis.json'), 'utf8')),
    );
    expect(saved.message).toStrictEqual(
      'Analysis failed; no source grades changed. Cause: Docker image pull failed: [REDACTED]',
    );
  } finally {
    vi.unstubAllEnvs();
    await rm(root, { recursive: true, force: true });
  }
});

const failedAnalystMessage = async (error: string, logs: string[]) => {
  const root = await mkdtemp(join(tmpdir(), 'malm-failed-analyst-'));
  vi.stubEnv('MALM_HOME', join(root, 'home'));
  try {
    const fixture = await createReviewFixture(join(root, 'home'));
    const results = await readResults(fixture.config.evaluation_id, {
      execution_id: fixture.executionId,
    });
    const traces = await prepareTraceArtifacts(results, '2026-10-30T00:00:00Z', { complete: true });
    const artifact = toEvaluationResultsArtifact(results, '2026-10-30T00:00:00Z', {
      tracePaths: new Map(traces.map((item) => [item.trace.trial_id, item.path])),
    });
    const directory = join(root, 'source');
    await mkdir(join(directory, 'traces'), { recursive: true });
    await writeFile(
      join(directory, 'results.json'),
      JSON.stringify({ ...artifact, schema_version: '0.4.0' }),
    );
    for (const trace of traces) {
      await writeFile(join(directory, trace.path), JSON.stringify(trace.trace));
    }
    const output = join(root, 'review');
    await analyzeBundleEvidence(
      await prepareBundleAnalysis([directory]),
      {
        harness: 'claude',
        model: 'anthropic/fixture-model',
        host: 'anthropic' as const,
        auth: { kind: 'api-key', key_env: 'TEST_KEY' },
      },
      {
        credential: 'fixture-secret',
        outputDirectory: output,
        prepareRuntime: () =>
          Promise.resolve({
            image_id: 'fixture',
            client_version: 'fixture',
            rewardkit_version: '0.2.3',
          }),
        execute: () => Promise.resolve({ status: 'error', output: '', error, usage: {}, logs }),
      },
    );
    return savedAnalysisSchema.parse(
      JSON.parse(await readFile(join(output, 'analysis.json'), 'utf8')),
    ).message;
  } finally {
    vi.unstubAllEnvs();
    await rm(root, { recursive: true, force: true });
  }
};

const cut = `Agent CLI 'claude' exited with code 1: {"is_error":true,"duration_api_ms":44889,"num_turns":10,"stop_reason":"tool_use",`;

test('a failed Claude analyst saves the error text from its process log, not the cut-off JSON', async () => {
  const stdout = JSON.stringify({
    is_error: true,
    subtype: 'error_during_execution',
    duration_api_ms: 44889,
    num_turns: 10,
    stop_reason: 'tool_use',
    result: 'Credit balance is too low. fixture-secret',
    session_id: 'session-1',
  });
  expect(await failedAnalystMessage(cut, [`stdout:\n${stdout}\nstderr:\n`])).toStrictEqual(
    "The analyst did not finish. Cause: Agent CLI 'claude' exited with code 1: Credit balance is too low. [REDACTED] (subtype: error_during_execution, stop_reason: tool_use, num_turns: 10)",
  );
});

test('a failed Claude analyst with a missing or malformed process log keeps the original message', async () => {
  const expected = `The analyst did not finish. Cause: ${cut}`;
  expect(await failedAnalystMessage(cut, [])).toStrictEqual(expected);
  expect(
    await failedAnalystMessage(cut, ['stdout:\n{"is_error":true,"res\nstderr:\n']),
  ).toStrictEqual(expected);
});
