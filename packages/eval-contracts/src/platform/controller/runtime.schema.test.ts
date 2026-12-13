import { expect, test } from 'vitest';
import { controllerNoStartProofSchema } from './runtime.schema.ts';

const scope = {
  org_id: '10000000-0000-4000-8000-000000000001',
  execution_id: '20000000-0000-4000-8000-000000000001',
  trial_id: 'scenario-0-coding-agent-0-repeat-1',
  attempt: 1,
  request_id: '30000000-0000-4000-8000-000000000001',
  controller_id: '40000000-0000-4000-8000-000000000001',
  controller_epoch: 1,
};
const now = '2026-11-26T10:00:00.000Z';
const unit = 'malm-kube-' + 'a'.repeat(32);
const host = {
  unit,
  group: `/system.slice/${unit}.service`,
  cgroup_absent: true,
  descendants_absent: true,
  boot_id: '50000000-0000-4000-8000-000000000001',
  observed_at: now,
};
const noStart = {
  protocol: 'controller_no_start_v1',
  scope,
  workspace_absent: true,
  placement: 'not_requested',
  host,
  observed_at: now,
};
const podIdentity = {
  namespace: 'malm-trials',
  name: 'child-' + 'b'.repeat(32),
  uid: '60000000-0000-4000-8000-000000000001',
  node_name: 'node-a',
  node_uid: '70000000-0000-4000-8000-000000000001',
  policy_uid: '80000000-0000-4000-8000-000000000001',
  pod_pids_limit: 192,
};
const podHost = {
  kind: 'pod',
  protocol: 'controller_child_pod_v1',
  unit: 'malm-report-' + 'c'.repeat(32),
  pods: [podIdentity],
  node_runtime_absent: true,
  workspace_absent: true,
  observed_at: now,
};
test('an old systemd no-start proof still parses', () => {
  expect(controllerNoStartProofSchema.parse(noStart)).toStrictEqual(noStart);
});

test('an in-cluster no-start proof parses with its unit and runner', () => {
  const inClusterHost = {
    unit,
    runner: 'in_cluster' as const,
    observed_at: now,
  };
  expect(controllerNoStartProofSchema.parse({ ...noStart, host: inClusterHost })).toStrictEqual({
    ...noStart,
    host: inClusterHost,
  });
});

test('a no-start proof keeps its bounded launch cause', () => {
  const cause = {
    code: 'CHILD_STAGING_FAILED',
    message: 'Child input staging failed; the pod never received its invocation.',
    next: 'Retry the execution; the unverified pod is deleted by UID.',
  };
  expect(controllerNoStartProofSchema.parse({ ...noStart, cause })).toStrictEqual({
    ...noStart,
    cause,
  });
  expect(() =>
    controllerNoStartProofSchema.parse({
      ...noStart,
      cause: { ...cause, code: 'lowercase' },
    }),
  ).toThrow();
});

test('a pod host cannot widen the no-start proof beyond systemd and in-cluster', () => {
  expect(() => controllerNoStartProofSchema.parse({ ...noStart, host: podHost })).toThrow();
});
