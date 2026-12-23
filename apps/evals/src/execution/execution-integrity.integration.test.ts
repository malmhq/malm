import { v4 as randomUUID } from 'uuid';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, onTestFinished, test, vi } from 'vitest';
import { candidate, config } from './rerun.fixture.ts';
import {
  createEvalExecution,
  finishEvalExecution,
  readExecutionRecord,
} from '../storage/execution-storage.ts';
import { readTrialRecords, saveTrialRecord } from '../storage/trial-storage.ts';
import { enumerateTrials } from './enumerate-trials.ts';
import { createTrialLifecycleRecorder } from './harbor/record-trial-lifecycle.ts';
import { writeScenarioTasks } from './harbor/write-scenario-tasks.ts';

const savedExecution = async () => {
  const root = await mkdtemp(join(tmpdir(), 'malm-execution-integrity-'));
  vi.stubEnv('MALM_HOME', root);
  onTestFinished(async () => {
    vi.unstubAllEnvs();
    await rm(root, { recursive: true, force: true });
  });
  const run = await createEvalExecution({ config, candidate });
  for (const trial of enumerateTrials(run.record.execution_id, config)) {
    await saveTrialRecord(run.directory, trial);
  }
  await finishEvalExecution(run.directory, run.record, { status: 'completed' });
  return {
    ...run,
    record: await readExecutionRecord(run.directory),
    trials: await readTrialRecords(run.directory),
  };
};

const startedTrial = (trial: ReturnType<typeof enumerateTrials>[number]) => ({
  trial_id: trial.trial_id,
  attempt: trial.attempt,
  coding_agent_index: trial.coding_agent_index,
  scenario_id: trial.scenario_id,
  harbor_directory: '/evidence/harbor',
});

test('an outcome without a start event is rejected without changing saved execution records', async () => {
  const run = await savedExecution();
  const record = await createTrialLifecycleRecorder(run.directory);
  await expect(
    record({
      event: 'trial_finished',
      harbor_trial_id: randomUUID(),
      timestamp: new Date().toISOString(),
      execution_failed: false,
    }),
  ).rejects.toMatchObject({
    message:
      'The runtime reported a trial outcome before its start event. Preserve the evidence; this trial cannot be associated with a scheduled trial reliably.',
  });
  expect(await readExecutionRecord(run.directory)).toStrictEqual(run.record);
  expect(await readTrialRecords(run.directory)).toStrictEqual(run.trials);
});

test('task instructions preserve authored text and debrief quotes it without interpolation', async () => {
  const run = await savedExecution();
  const scenario = config.scenarios[0];
  expect.assert(scenario);
  const prompt = 'Keep this attempt and {{expectations}} as quoted context.';
  const [task] = await writeScenarioTasks({
    directory: join(run.directory, 'execution'),
    evaluationDirectory: run.directory,
    preparationEvidenceDirectory: join(run.directory, 'evidence/preparation'),
    config: { ...config, scenarios: [{ ...scenario, prompt }] },
    candidate,
  });
  expect.assert(task);
  const instruction = await readFile(join(task, 'steps/debrief/instruction.md'), 'utf8');
  expect.assert(instruction.includes(`Original task (quoted context): ${JSON.stringify(prompt)}`));
  expect(instruction).not.toMatch(/expectation_id|"expectation_review"|self-review/u);
  expect(await readFile(join(task, 'steps/task/instruction.md'), 'utf8')).toStrictEqual(prompt);
  expect(await readExecutionRecord(run.directory)).toStrictEqual(run.record);
  expect(await readTrialRecords(run.directory)).toStrictEqual(run.trials);
});

test('a trial that waited for a full provider has a duration without the wait', async () => {
  const execution = await savedExecution();
  const trials = enumerateTrials(execution.record.execution_id, config).slice(0, 2);
  const record = await createTrialLifecycleRecorder(execution.directory);
  // The first trial waited 15 of its 17 minutes; the second never waited.
  for (const [index, trial] of trials.entries()) {
    const event = { harbor_trial_id: randomUUID(), timestamp: '2026-01-01T10:00:00.123456Z' };
    await record({
      ...event,
      event: 'trial_started',
      ...startedTrial(trial),
    });
    await record({
      ...event,
      event: 'trial_finished',
      timestamp: '2026-01-01T10:17:00.123456Z',
      execution_failed: false,
      ...(index === 0 ? { room_wait_ms: 900_000 } : {}),
    });
  }
  const saved = await readTrialRecords(execution.directory, trials);
  expect(saved.map((trial) => trial.started_at)).toStrictEqual([
    '2026-01-01T10:15:00.123Z',
    '2026-01-01T10:00:00.123456Z',
  ]);
});

test('an install failure in the sandbox is a trial setup failure with its log, not a grade', async () => {
  const execution = await savedExecution();
  const trial = enumerateTrials(execution.record.execution_id, config)[0];
  expect.assert(trial);
  const completed = vi.fn();
  const record = await createTrialLifecycleRecorder(execution.directory, {
    onCompleted: completed,
  });
  await record({
    event: 'trial_started',
    harbor_trial_id: '22222222-2222-4222-8222-222222222222',
    timestamp: new Date().toISOString(),
    ...startedTrial(trial),
  });
  await record({
    event: 'trial_finished',
    harbor_trial_id: '22222222-2222-4222-8222-222222222222',
    timestamp: new Date().toISOString(),
    execution_failed: true,
    setup_failure: { code: 'TRIAL_SETUP_FAILED', log: 'npm ERR! 404 tool@1.4.2' },
  });
  const [saved] = await readTrialRecords(execution.directory);
  expect(saved?.status).toBe('failed');
  expect(saved?.reason).toBe(
    'TRIAL_SETUP_FAILED: the interface could not be installed in the sandbox. npm ERR! 404 tool@1.4.2',
  );
  // A setup failure never starts grading as if the interface had run.
  expect(completed).not.toHaveBeenCalled();
});
