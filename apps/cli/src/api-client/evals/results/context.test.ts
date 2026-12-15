import { expect, test, vi } from 'vitest';
import { ApiHttpError } from '../../client.ts';
import type * as Client from '../../client.ts';
import { jsonHash } from '../setup/definition.ts';
import { loadEvidence } from './context.ts';

const boundary = vi.hoisted(() => ({ request: vi.fn(), read: vi.fn() }));
vi.mock('../../account.ts', () => ({ loadAccount: vi.fn(() => Promise.resolve(account)) }));
vi.mock('../execution/access.ts', () => ({ readExecution: boundary.read }));
vi.mock('../../client.ts', async (original) => ({
  ...(await original<typeof Client>()),
  requestApiJson: boundary.request,
}));

const account = {
  origin: 'https://fixture.invalid',
  key: 'k',
  identity: { organization: { id: 'org-1' } },
};
const execution = {
  id: 'exec-1',
  org_id: 'org-1',
  evaluation_id: 'eval-1',
  work_request: { request_id: 'req-1', action: 'execute', action_revision: 1 },
  config_snapshot: { name: 'config' },
  input_manifest: { sha256: 'input' },
  selection_manifest: { sha256: 'selection', count: 2 },
  selected_trials: [],
};
const checkpoint = {
  protocol: 'controller_execution_checkpoint_v1',
  org_id: 'org-1',
  evaluation_id: 'eval-1',
  execution_id: 'exec-1',
  request_id: 'req-1',
  action_revision: 1,
  status: 'running',
  config_sha256: jsonHash(execution.config_snapshot),
  input_sha256: 'input',
  selection_sha256: 'selection',
  progress: { total: 2 },
};
const ids = { execution: 'exec-1', evaluation: 'eval-1' };
const load = () =>
  loadEvidence({ profile: 'fixture', allowLoopbackHttp: false }, ids, new AbortController().signal);

test('a checkpoint for the current request is accepted as current evidence', async () => {
  boundary.read.mockResolvedValue(execution);
  boundary.request.mockResolvedValue(checkpoint);
  await expect(load()).resolves.toMatchObject({
    current: true,
    hash: jsonHash(checkpoint),
    source: null,
  });
});

test.each([
  ['another organization', { ...checkpoint, org_id: 'org-2' }],
  ['another selection', { ...checkpoint, selection_sha256: 'other' }],
  ['another input', { ...checkpoint, input_sha256: 'other' }],
  ['another request revision', { ...checkpoint, request_id: 'req-0', action_revision: 2 }],
])('a checkpoint from %s is rejected', async (_name, manifest) => {
  boundary.read.mockResolvedValue(execution);
  boundary.request.mockResolvedValue(manifest);
  await expect(load()).rejects.toMatchObject({ code: 'RESULT_SCOPE_INVALID' });
});

test('an execution without a checkpoint yet loads with no manifest', async () => {
  boundary.read.mockResolvedValue(execution);
  boundary.request.mockRejectedValue(new ApiHttpError(404));
  await expect(load()).resolves.toMatchObject({ manifest: null, current: false, source: null });
});
