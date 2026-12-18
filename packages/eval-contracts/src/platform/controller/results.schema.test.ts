import { expect, test } from 'vitest';
import { sha256 } from '@malm/contracts';
import { controllerExecutionCheckpointSchema } from './results.schema.ts';

const id = (n: number) => `10000000-0000-4000-8000-00000000000${String(n)}`;
const html = '<html></html>';
const file = (path: string) => ({ path, bytes: 2, sha256: sha256(Buffer.from(path)) });
const manifest = (files: unknown[]) => ({
  org_id: id(1),
  evaluation_id: id(2),
  execution_id: id(3),
  request_id: id(4),
  controller_id: id(5),
  action_revision: 1,
  protocol: 'controller_execution_checkpoint_v1',
  sequence: 1,
  status: 'completed',
  config_sha256: 'a'.repeat(64),
  input_sha256: 'b'.repeat(64),
  preparation_sha256: null,
  selection_sha256: 'c'.repeat(64),
  progress: {
    total: 0,
    queued: 0,
    preparing: 0,
    running: 0,
    finalizing: 0,
    stopping: 0,
    completed: 0,
    failed: 0,
    cancelled: 0,
    unknown: 0,
    retained: 0,
  },
  result_pages: null,
  result_entries: 0,
  redaction_checked: true,
  inline_report_html: html,
  files: [
    { path: 'report.html', bytes: Buffer.byteLength(html), sha256: sha256(Buffer.from(html)) },
    ...files,
  ],
});

test('a manifest lists results.json and one trace per trial after report.html', () => {
  const files = [file('results.json'), file('traces/trial-1.json'), file('traces/trial-2.json')];
  expect(controllerExecutionCheckpointSchema.parse(manifest(files)).files.slice(1)).toStrictEqual(
    files,
  );
  expect(controllerExecutionCheckpointSchema.safeParse(manifest([])).success).toBe(true);
});

test('traces without results.json, or a repeated path, are refused', () => {
  const trace = file('traces/trial-1.json');
  expect(controllerExecutionCheckpointSchema.safeParse(manifest([trace])).success).toBe(false);
  expect(
    controllerExecutionCheckpointSchema.safeParse(manifest([file('results.json'), trace, trace]))
      .success,
  ).toBe(false);
});
