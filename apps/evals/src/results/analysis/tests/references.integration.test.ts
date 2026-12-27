import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { expect, test, vi } from 'vitest';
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
        'Left out for naming something that does not exist: finding f2, suggestion r2, suggestion r3.',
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
