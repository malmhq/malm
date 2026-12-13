import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, onTestFinished, test } from 'vitest';
import {
  enumerateTrials,
  evalConfigSchema,
  preparedEvalCandidateSchema,
  type taskEnforcementSchema,
} from '@malm/eval-contracts';
import type { z } from 'zod';
import { evalMcpForwarderComposeSchema } from './proxies/forwarder-compose.schema.ts';
import { harborEvaluationJobSchema } from './harbor/schemas/harbor-evaluation-job.schema.ts';
import { writeJobConfig } from './harbor/write-job-config.ts';

const config = evalConfigSchema.parse({
  name: 'Install at start',
  evaluation_id: 'install-at-start',
  company: {
    id: 'malm',
    name: 'Malm',
    logo_url: 'https://example.com/logo.svg',
    product: { id: 'install-at-start', name: 'Install at start' },
  },
  source: { kind: 'npm', package: 'tool-cli', version: '1.4.2' },
  interface: { kind: 'cli', command: 'tool', readiness_args: ['--version'] },
  env: {
    TOOL_TOKEN: { secret: 'customer' },
    OPENAI_API_KEY: { kind: 'env', from_env: 'OPENAI_API_KEY' },
    // An alias of the agent key must not reach setup under another name.
    AGENT_ALIAS: { kind: 'env', from_env: 'OPENAI_API_KEY' },
  },
  agents: [
    { kind: 'codex', model: 'gpt-5.5', auth: { kind: 'api-key', key_env: 'OPENAI_API_KEY' } },
  ],
  settings: { repetitions: 1, concurrency: 1 },
  scenarios: [
    {
      id: 'scenario-0',
      prompt: 'Run the tool.',
      requirements: [
        { id: 'output', kind: 'file', path: '/workspace/result', expect: { exists: true } },
      ],
    },
  ],
});

const runtime = {
  kind: 'docker' as const,
  image: 'malm-eval-runtime:pinned',
  image_id: `sha256:${'a'.repeat(64)}`,
  platform: 'linux/amd64' as const,
  agent_installations: ['claude@2.1.308', 'codex@0.164.0', 'opencode@1.19.4'],
  working_directory: '/workspace',
};
const script = '#!/bin/sh\nset -eu\nnpm install --global tool-cli@1.4.2\n';
const scriptSha256 = createHash('sha256').update(script).digest('hex');
const candidate = preparedEvalCandidateSchema.parse({
  kind: 'cli',
  identity: { name: 'tool', version: '1.4.2' },
  command: 'tool',
  args: [],
  inspection: { kind: 'cli', command: 'tool' },
  runtime,
  install: {
    script,
    sha256: scriptSha256,
    checked: true,
    commands: ['tool'],
    uploads: [{ source: '/prepared/tool', target: '/opt/malm/install/upload/tool' }],
  },
});
const profile: z.infer<typeof taskEnforcementSchema> = {
  protocol: 'split_v1',
  effective_concurrency: 1,
  process: { cpu_millis: 500, memory_mib: 768, pids: 192 },
  main: { cpu_millis: 500, memory_mib: 1024, pids: 64 },
};

test('every trial uploads the exact install script and runs setup as root before the agent', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'malm-write-job-install-'));
  onTestFinished(async () => {
    await rm(directory, { recursive: true, force: true });
  });
  const task = join(directory, 'task');
  const attempts = enumerateTrials('install-at-start', config);
  await writeJobConfig({
    directory,
    workspaceDirectory: directory,
    attempts,
    evidenceDirectory: directory,
    executionId: 'install-at-start',
    config,
    candidate,
    taskDirectories: [task],
    taskEnforcement: profile,
    // The per-trial model key reaches the agent through its own binding, never setup.
    modelCredentials: attempts.map((trial) => ({
      trial_id: trial.trial_id,
      attempt: trial.attempt,
      credential_env: 'MALM_MODEL_KEY',
      base_url: 'https://gateway.example/v1',
    })),
  });
  expect(await readFile(join(directory, 'install.sh'), 'utf8')).toBe(script);
  const job = harborEvaluationJobSchema.parse(
    JSON.parse(await readFile(join(directory, 'harbor-job.json'), 'utf8')),
  );
  for (const agent of job.agents) {
    expect(agent.kwargs['malm_install']).toStrictEqual({
      script: join(directory, 'install.sh'),
      uploads: [{ source: '/prepared/tool', target: '/opt/malm/install/upload/tool' }],
      // Trial secrets reach setup; no model or sandbox secret name is added.
      env_names: ['TOOL_TOKEN'],
    });
    // Malm runs no setup timeout; the sandbox lifetime is the only backstop.
    expect(agent.override_setup_timeout_sec).toBe(604_800);
  }
  const compose = evalMcpForwarderComposeSchema.parse(
    JSON.parse(await readFile(join(task, 'environment/docker-compose.yaml'), 'utf8')),
  );
  const main = compose.services.main;
  expect.assert('user' in main);
  // The root install needs a writable filesystem; the agent still runs as malm.
  expect({ user: main.user, read_only: main.read_only }).toStrictEqual({
    user: '1000:1000',
    read_only: false,
  });
});
