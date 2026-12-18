import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { controllerReportInvocationSchema } from '@malm/eval-contracts';
import {
  controllerId,
  evaluationId,
  first,
  executionId,
  json,
  orgId,
  recordPath,
  requestId,
  runRecord,
  trialId,
  trialRecord,
} from '../../supervision/capture/collect.fixture.ts';
import { renderInteractiveControllerReport } from './interactive-report.ts';

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(directories.splice(0).map((path) => rm(path, { recursive: true })));
});

const sha = 'a'.repeat(64);
const debriefPath = `trials/${trialId}/attempts/1/evidence/harbor/${trialId}__a1/steps/debrief/agent/trajectory.json`;
const feedback = {
  interface_usage: { used: true, explanation: 'I invoked the evaluated semver CLI once.' },
  friction: [],
  helpful: [{ interaction: 'semver bump', observation: 'Clear output.', benefit: 'Fast check.' }],
};

test('a retained trial shows the agent feedback from its debrief trajectory', async () => {
  const root = await mkdtemp(join(tmpdir(), 'malm-interactive-report-'));
  directories.push(root);
  const trialDirectory = join(root, 'evidence', '0');
  const write = async (path: string, body: Buffer | string) => {
    await mkdir(dirname(join(trialDirectory, path)), { recursive: true });
    await writeFile(join(trialDirectory, path), body);
  };
  const execution = runRecord({ status: 'completed', trials: [first] });
  await write('execution.json', json(execution));
  // The record names the directory it was captured in, not where it is staged now.
  await write(
    recordPath,
    json(
      trialRecord({
        status: 'completed',
        reason: undefined,
        harbor_directory: `/capture-time/${trialId}__a1`,
      }),
    ),
  );
  await write(
    debriefPath,
    JSON.stringify({
      schema_version: 'ATIF-v1.4',
      session_id: 'debrief',
      steps: [{ step_id: 1, source: 'agent', message: JSON.stringify(feedback) }],
    }),
  );
  const files = [recordPath, 'execution.json', debriefPath].map((path) => ({
    path,
    bytes: 1,
    sha256: sha,
  }));
  await write(
    'checkpoint.json',
    json({
      schema_version: 1,
      protocol: 'trial_capture_v1',
      org_id: orgId,
      execution_id: executionId,
      trial_id: trialId,
      attempt: 1,
      request_id: requestId,
      controller_id: controllerId,
      evaluation_id: evaluationId,
      action_revision: 1,
      sequence: 1,
      status: 'completed',
      config_sha256: sha,
      input_sha256: sha,
      preparation_sha256: sha,
      release_hash: sha,
      redaction_checked: true,
      attempts: [
        {
          trial_id: trialId,
          attempt: 1,
          status: 'completed',
          record: recordPath,
          grade: null,
        },
      ],
      files,
    }),
  );
  const summary = controllerReportInvocationSchema.shape.summary.parse({
    org_id: orgId,
    evaluation_id: evaluationId,
    execution_id: executionId,
    request_id: requestId,
    controller_id: controllerId,
    action_revision: 1,
    protocol: 'controller_execution_checkpoint_v1',
    sequence: 1,
    status: 'completed',
    config_sha256: sha,
    input_sha256: sha,
    preparation_sha256: null,
    selection_sha256: sha,
    progress: {
      total: 1,
      queued: 0,
      preparing: 0,
      running: 0,
      finalizing: 0,
      stopping: 0,
      completed: 1,
      failed: 0,
      cancelled: 0,
      unknown: 0,
      retained: 0,
    },
    result_pages: { key: 'pages', bytes: 1, sha256: sha },
    result_entries: 1,
    redaction_checked: true,
  });
  const { html } = await renderInteractiveControllerReport(root, summary);
  expect(html).toContain('I invoked the evaluated semver CLI once.');
  expect(html).not.toContain('Experience feedback not collected.');
});
