import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { savedAnalysisSchema } from '@malm/eval-contracts';
import { analyzeBundleEvidence } from '../bundles/analyze.ts';
import { prepareSingleBundle } from './fixtures/bundle.fixture.ts';

test('an analyst reference to something that does not exist is left out, not the whole analysis', async () => {
  const root = await mkdtemp(join(tmpdir(), 'malm-invented-reference-'));
  vi.stubEnv('MALM_HOME', join(root, 'home'));
  try {
    const prepared = await prepareSingleBundle(root);
    const evidence = prepared.packet.evidence.find((item) => item.kind === 'trace');
    expect.assert(evidence);
    const finding = {
      id: 'f1',
      title: 'Invoice lookup returned account data',
      observation: 'The invoices.list tool returned invoice data.',
      significance: 'The agent had data for the requested account.',
      support: 'interaction',
      attribution: 'interface',
      trial_ids: [],
      evidence_ids: [evidence.id],
      fact_ids: [],
      limitations: [],
    };
    const suggestion = {
      title: 'Show the invoice total',
      kind: 'product_experiment',
      proposed_change: 'Return the total with the list.',
      rationale: 'The agent added amounts itself.',
      validation: 'Compare tool calls.',
    };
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
                  ...finding,
                  pattern_ids: ['lookup', 'unmatched', 'unscoped', 'undeclared'],
                  measurement_ids: ['measurement-0-tool_calls', 'measurement-0-interface_calls'],
                },
                { ...finding, id: 'f2', evidence_ids: ['interaction-9999'] },
              ],
              recommendations: [
                { ...suggestion, id: 'r1', finding_ids: ['f1'] },
                { ...suggestion, id: 'r2', finding_ids: ['f2'] },
                { ...suggestion, id: 'r3', finding_ids: ['f9'] },
              ],
              patterns: [
                { id: 'lookup', field: 'tool_name', match: 'invoices.list' },
                { id: 'unmatched', field: 'tool_name', match: 'no.such.call' },
                {
                  id: 'unscoped',
                  field: 'tool_name',
                  match: 'invoices.list',
                  scenario_ids: ['no-such-scenario'],
                },
              ],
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
    expect({
      message: saved.message,
      findings: saved.output?.findings.map((item) => ({
        id: item.id,
        pattern_ids: item.pattern_ids,
        measurement_ids: item.measurement_ids,
        limitations: item.limitations,
      })),
      recommendations: saved.output?.recommendations.map((item) => item.id),
      patterns: saved.output?.patterns?.map((item) => item.id),
      measured: saved.measurements?.flatMap((item) => item.pattern_id ?? []),
    }).toStrictEqual({
      message:
        'Left out of the report: finding f2: A finding references missing evidence.; suggestion r2: A recommendation references an unknown finding.; suggestion r3: A recommendation references an unknown finding.; pattern unmatched: It matches no recorded interaction.; pattern unscoped: It matches no recorded interaction.',
      findings: [
        {
          id: 'f1',
          pattern_ids: ['lookup'],
          measurement_ids: ['measurement-0-tool_calls'],
          limitations: ['A link to a measurement or pattern that does not exist was removed.'],
        },
      ],
      recommendations: ['r1'],
      patterns: ['lookup'],
      measured: ['lookup'],
    });
  } finally {
    vi.unstubAllEnvs();
    await rm(root, { recursive: true, force: true });
  }
});

describe('each part of an analyst reply is checked by itself', () => {
  let root: string;
  let prepared: Awaited<ReturnType<typeof prepareSingleBundle>>;
  let evidenceId: string;
  let resultId: string;

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'malm-analyst-defects-'));
    vi.stubEnv('MALM_HOME', join(root, 'home'));
    prepared = await prepareSingleBundle(root);
    const id = (kind: string) =>
      prepared.packet.evidence.find((item) => item.kind === kind)?.id ?? '';
    evidenceId = id('trace');
    resultId = id('result');
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    await rm(root, { recursive: true, force: true });
  });

  const finding = (id: string, change: object = {}) => ({
    id,
    title: 'Invoice lookup returned account data',
    observation: 'The invoices.list tool returned invoice data.',
    significance: 'The agent had data for the requested account.',
    support: 'interaction',
    attribution: 'interface',
    trial_ids: [],
    evidence_ids: [evidenceId],
    fact_ids: [],
    limitations: [],
    ...change,
  });

  const suggestion = (id: string, change: object = {}) => ({
    id,
    title: 'Show the invoice total',
    finding_ids: ['f1'],
    kind: 'product_experiment',
    proposed_change: 'Return the total with the list.',
    rationale: 'The agent added amounts itself.',
    validation: 'Compare tool calls.',
    ...change,
  });

  let runs = 0;
  const analyze = async (reply: string) => {
    runs += 1;
    const output = join(root, `review-${String(runs)}`);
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
            output: reply,
            error: null,
            usage: {},
            logs: [],
          }),
      },
    );
    const saved = savedAnalysisSchema.parse(
      JSON.parse(await readFile(join(output, 'analysis.json'), 'utf8')),
    );
    const raw = await readFile(
      join(output, 'analysis', result.analysis_id, 'response.txt'),
      'utf8',
    );
    return { saved, raw };
  };

  test.each([
    ['a title over the limit', () => ({ title: 'x'.repeat(81) }), /^finding f2: title: /u],
    ['an unknown property', () => ({ priority: 1 }), /^finding f2: .*priority/u],
    ['a generic title', () => ({ title: 'Some trials failed' }), /specific observed behavior/u],
    ['evidence that does not exist', () => ({ evidence_ids: ['invented'] }), /missing evidence/u],
    [
      'support its evidence lacks',
      () => ({ support: 'agent_reported' }),
      /not present in the cited/u,
    ],
    [
      'only a recorded outcome',
      () => ({ support: 'recorded_result', evidence_ids: [resultId] }),
      /Outcome-only/u,
    ],
    ['a repeated finding ID', () => ({ id: 'f1' }), /^finding f1: Duplicate finding ID/u],
  ])('leaves out a finding with %s', async (_label, change, reason) => {
    const { saved } = await analyze(
      JSON.stringify({
        findings: [finding('f1'), finding('f2', change())],
        recommendations: [],
      }),
    );
    expect(saved.status).toStrictEqual('completed');
    expect(saved.output?.findings.map((item) => item.id)).toStrictEqual(['f1']);
    expect(saved.message?.replace('Left out of the report: ', '')).toMatch(reason);
  });

  test.each([
    ['a finding that is not an object', { findings: [null] }, /finding #2: /u],
    [
      'a suggestion with a missing field',
      { recommendations: [suggestion('r2', { validation: undefined })] },
      /suggestion r2: validation: /u,
    ],
    [
      'a repeated suggestion ID',
      { recommendations: [suggestion('r1')] },
      /Duplicate suggestion ID/u,
    ],
    ['a malformed pattern', { patterns: [{ id: 'p', field: 'nope' }] }, /pattern p: field: /u],
    [
      'a repeated pattern ID',
      { patterns: [{ id: 'lookup', field: 'tool_name', match: 'invoices.list' }] },
      /Duplicate pattern ID/u,
    ],
  ])('leaves out %s', async (_label, extra, reason) => {
    const base = {
      findings: [finding('f1')],
      recommendations: [suggestion('r1')],
      patterns: [{ id: 'lookup', field: 'tool_name', match: 'invoices.list' }],
    };
    const added: { findings?: unknown[]; recommendations?: unknown[]; patterns?: unknown[] } =
      extra;
    const { saved } = await analyze(
      JSON.stringify({
        findings: [...base.findings, ...(added.findings ?? [])],
        recommendations: [...base.recommendations, ...(added.recommendations ?? [])],
        patterns: [...base.patterns, ...(added.patterns ?? [])],
      }),
    );
    expect({
      findings: saved.output?.findings.map((item) => item.id),
      recommendations: saved.output?.recommendations.map((item) => item.id),
      patterns: saved.output?.patterns?.map((item) => item.id),
    }).toStrictEqual({ findings: ['f1'], recommendations: ['r1'], patterns: ['lookup'] });
    expect(saved.message).toMatch(reason);
  });

  test('repairs links that code owns and repeated evidence, without a note', async () => {
    const { saved } = await analyze(
      JSON.stringify({
        findings: [
          finding('f1', {
            trial_ids: ['invented'],
            fact_ids: ['invented'],
            evidence_ids: [evidenceId, evidenceId],
          }),
        ],
        recommendations: [],
      }),
    );
    expect({
      message: saved.message,
      evidence: saved.output?.findings.map((item) => item.evidence_ids),
    }).toStrictEqual({ message: null, evidence: [[evidenceId]] });
  });

  test.each([
    [
      'no usable finding',
      JSON.stringify({
        findings: [{ id: 'f1', title: 'fixture-secret' }],
        recommendations: [],
      }),
      /No finding in the analyst reply could be used\. finding f1: /u,
    ],
    ['text that is not JSON', 'I could not finish. fixture-secret', /Cause: /u],
    ['no findings list', '{"note":"fixture-secret"}', /findings/u],
  ])('fails on %s and keeps the redacted reply', async (_label, reply, reason) => {
    const { saved, raw } = await analyze(reply);
    expect(saved.status).toStrictEqual('error');
    expect(saved.message).toMatch(reason);
    expect(raw).toStrictEqual(reply.replace('fixture-secret', '[REDACTED]'));
  });
});
