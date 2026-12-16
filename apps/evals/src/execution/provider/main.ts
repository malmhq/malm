import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { parseJson } from '@malm/contracts';
import {
  controllerProviderRuntimeInvocationSchema,
  controllerRuntimeResultSchema,
} from '@malm/eval-contracts';
import type { ControllerAgentActivity } from '@malm/eval-contracts';
import { executeAssignedEvaluation } from '../assigned/execute.ts';
import { providerChannel } from './channel.ts';
import { EvaluationError } from '../errors.ts';
import { executionFailures } from '../errors.catalogue.ts';

const readStdio = () => {
  const input = process.stdin;
  let bytes = 0;
  input.on('data', (chunk: Buffer) => {
    bytes += chunk.byteLength;
    if (bytes > 1024 ** 2 + 65536) {
      input.destroy(new Error('Controller runtime input exceeded its allowance.'));
    }
  });
  const lines = createInterface({ input, crlfDelay: Infinity });
  return {
    replies: lines[Symbol.asyncIterator](),
    output: process.stdout,
    close: () => {
      lines.close();
      input.destroy();
    },
    requestPrefix: 'request ',
  };
};

type ControllerStdio = ReturnType<typeof readStdio>;

const readInvocation = async (stdio: ControllerStdio) => {
  const first = await stdio.replies.next();
  if (first.done || typeof first.value !== 'string' || Buffer.byteLength(first.value) > 1024 ** 2) {
    throw new EvaluationError(executionFailures.providerAssignmentOversized);
  }
  return controllerProviderRuntimeInvocationSchema.parse(parseJson(first.value));
};

const assertProviderAssignment = (
  input: ReturnType<typeof controllerProviderRuntimeInvocationSchema.parse>,
) => {
  const { assignment } = input;
  if (!assignment.provider) {
    throw new EvaluationError(executionFailures.providerAssignmentMissing);
  }
  if (!assignment.task_enforcement || !assignment.directory.startsWith('/')) {
    throw new EvaluationError(executionFailures.controllerAssignmentUnbounded);
  }
};

/** The controller container's own cgroup bounds, read best-effort for the run record. */
const runtimeBounds = async () => {
  const read = async (name: string) =>
    (await readFile(join('/sys/fs/cgroup', name), 'utf8').catch(() => 'max')).trim();
  return {
    memory_max: await read('memory.max'),
    swap_max: await read('memory.swap.max'),
    pids_max: await read('pids.max'),
    cpu_max: await read('cpu.max'),
  };
};

const reportAgentActivity = (event: ControllerAgentActivity) => {
  process.stdout.write('telemetry ' + JSON.stringify(event) + '\n');
};

const run = async (stdio: ControllerStdio) => {
  const input = await readInvocation(stdio);
  assertProviderAssignment(input);
  const cancellation = new AbortController();
  const abort = () => {
    cancellation.abort();
  };
  process.once('SIGTERM', abort);
  process.once('SIGINT', abort);
  const controller = providerChannel(stdio, cancellation, input.scope);
  const bounds = await runtimeBounds();
  const readResources = async () => ({
    ...bounds,
    memory_peak: (await readFile('/sys/fs/cgroup/memory.peak', 'utf8').catch(() => '0')).trim(),
  });
  try {
    const result = await executeAssignedEvaluation(input.assignment, {
      signal: cancellation.signal,
      effectiveConcurrency: 1,
      onAgentActivity: reportAgentActivity,
      onTrialSandbox: async (value) => controller.sandbox(value),
      onTrialCompleted: async (trial) => controller.complete(trial, await readResources()),
    });
    const resources = await readResources();
    const outcome = controllerRuntimeResultSchema.parse({
      execution_id: result.execution_id,
      status: result.status,
      resources,
    });
    process.stdout.write('result ' + JSON.stringify(outcome) + '\n');
    if (result.status !== 'completed') {
      process.exitCode = 1;
    }
  } finally {
    await controller.close();
    process.removeListener('SIGTERM', abort);
    process.removeListener('SIGINT', abort);
  }
};

await run(readStdio());
