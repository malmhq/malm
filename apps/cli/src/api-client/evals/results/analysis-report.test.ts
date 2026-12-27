import { expect, test, vi } from 'vitest';
import type * as Client from '../../client.ts';
import { analysisSummary, loadAnalysisDownload } from './analysis-report.ts';

const boundary = vi.hoisted(() => ({ read: vi.fn() }));
vi.mock('../../client.ts', async (original) => ({
  ...(await original<typeof Client>()),
  readApiJson: boundary.read,
}));

const execution = '10000000-0000-4000-8000-000000000003';
const earlier = '10000000-0000-4000-8000-000000000006';
const failed = '10000000-0000-4000-8000-000000000007';
const account = {
  origin: 'https://fixture.invalid',
  key: 'key',
  identity: { organization: { id: '10000000-0000-4000-8000-000000000001' } },
};
const failedExecution = {
  id: execution,
  analysis: {
    id: failed,
    state: 'error' as const,
    error: 'It failed.',
    last_success_id: null,
    step: null,
    updated_at: '2026-12-24T00:00:00.000Z',
  },
};
const run = () =>
  analysisSummary(
    account,
    {
      id: execution,
      analysis: {
        id: failed,
        state: 'error',
        error: 'It failed.',
        last_success_id: earlier,
        step: null,
        updated_at: '2026-12-24T00:00:00.000Z',
      },
    },
    new AbortController().signal,
  );

test('a report from an earlier report is labelled as not current', async () => {
  boundary.read.mockResolvedValueOnce({
    id: earlier,
    execution_id: execution,
    is_source_current: false,
    is_settings_current: true,
    view_url: 'https://fixture.invalid/view',
  });
  expect(await run()).toStrictEqual({
    id: failed,
    state: 'error',
    error: 'It failed.',
    last_success_id: earlier,
    step: null,
    updated_at: '2026-12-24T00:00:00.000Z',
    report_id: earlier,
    view_url: 'https://fixture.invalid/view',
    report_current: false,
    report_error: null,
  });
});

test('changed analysis settings alone do not make a report earlier', async () => {
  boundary.read.mockResolvedValueOnce({
    id: earlier,
    execution_id: execution,
    is_source_current: true,
    is_settings_current: false,
    view_url: 'https://fixture.invalid/view',
  });
  expect(await run()).toMatchObject({ report_current: true });
});

test('an unreadable analysis report does not fail the results read', async () => {
  boundary.read.mockRejectedValueOnce(new Error('Not found'));
  expect(await run()).toMatchObject({
    report_id: null,
    view_url: null,
    report_current: null,
    report_error: 'Not found',
  });
});

test('a failed analysis that saved no files does not fail the download', async () => {
  boundary.read.mockResolvedValueOnce({
    id: failed,
    execution_id: execution,
    status: 'error',
    output: null,
  });
  expect(
    await loadAnalysisDownload(account, failedExecution, new AbortController().signal),
  ).toStrictEqual(null);
});
