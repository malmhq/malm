import { expect, test } from 'vitest';
import { drawReport } from './draw.ts';
import type { ReportInput } from '../report-data.ts';

const input: ReportInput = {
  name: 'demo',
  results: {
    schema_version: '0.4.0',
    generated_at: '2026-11-01T00:00:00.000Z',
    evaluation_id: 'evaluation',
    report: 'report.html',
    execution: {
      execution_id: 'execution',
      company: { id: 'demo', name: 'Demo', product: { id: 'demo', name: 'demo' } },
      status: 'completed',
      created_at: '2026-11-01T00:00:00.000Z',
      finished_at: null,
      failure: null,
      finalization_errors: [],
      grading_errors: [],
      interface: 'cli',
      candidate: { kind: 'cli', name: 'demo' },
      summary: {
        passed: 0,
        failed: 0,
        ungradable: 0,
        errors: 0,
        not_graded: 0,
        total: 0,
        graded: 0,
        pass_rate: null,
        coverage: null,
      },
      coding_agents: [],
      scenarios: [],
      trials: [],
      cells: [],
    },
  },
};

test('a disconnected request stops its drawing and frees the next one', async () => {
  const gone = new AbortController();
  const stopped = drawReport(input, gone.signal);
  const next = drawReport(input, new AbortController().signal);
  gone.abort(new Error('client left'));

  await expect(stopped).rejects.toThrow('client left');
  expect((await next).subarray(0, 4).toString()).toBe('%PDF');
});
