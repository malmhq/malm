import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import {
  enumerateTrials,
  evalConfigSchema,
  preparedEvalCandidateSchema,
  type taskEnforcementSchema,
} from '@malm/eval-contracts';
import type { z } from 'zod';
import { writeJobConfig } from './harbor/write-job-config.ts';
import { harborEvaluationJobSchema } from './harbor/schemas/harbor-evaluation-job.schema.ts';

const fixtures = join(import.meta.dirname, '../../../../fixtures/local-eval-run');
const contract = join(import.meta.dirname, './harbor/tests/fixtures/semver-pass-assignment.json');
const profile: z.infer<typeof taskEnforcementSchema> = {
  protocol: 'split_v1',
  effective_concurrency: 1,
  process: { cpu_millis: 500, memory_mib: 768, pids: 192 },
  main: { cpu_millis: 500, memory_mib: 1024, pids: 64 },
};

const labels = {
  'malm.io/org': '00000000-0000-4000-8000-000000000001',
  'malm.io/execution': '00000000-0000-4000-8000-000000000002',
  'malm.io/trial': 'scenario-0-agent-0-repeat-1',
  'malm.io/attempt': '1',
  'malm.io/intent': '00000000-0000-4000-8000-000000000003',
};

// The Python launcher reads this file in `harbor-assignment.py`. Its own test
// parses the same fixture, so a renamed field fails on both sides of the seam.
test('the assignment writer keeps the shape the Harbor launcher reads', async () => {
  const config = evalConfigSchema.parse(
    JSON.parse(await readFile(join(fixtures, 'semver-pass/eval.json'), 'utf8')),
  );
  const candidate = preparedEvalCandidateSchema.parse({
    kind: 'mcp-http',
    name: 'semver',
    url: 'https://example.invalid/mcp',
    identity: { name: 'semver' },
    inspection: { kind: 'mcp', tools: [] },
    runtime: {
      kind: 'docker',
      image: 'saved-image',
      image_id: 'sha256:' + 'a'.repeat(64),
      platform: 'linux/arm64',
      agent_installations: ['claude'],
      working_directory: '/workspace',
    },
  });
  const directory = await mkdtemp(join(tmpdir(), 'malm-assignment-contract-'));
  try {
    const attempts = enumerateTrials(config.evaluation_id, config);
    const attempt = attempts[0];
    if (!attempt) {
      throw new Error('The semver-pass fixture must enumerate one trial.');
    }
    const task = join(directory, 'tasks', config.scenarios[0]?.id ?? 'task');
    await mkdir(task, { recursive: true });
    await writeJobConfig({
      directory,
      workspaceDirectory: '/malm/workspace',
      attempts,
      evidenceDirectory: join(directory, 'evidence'),
      executionId: config.evaluation_id,
      config,
      candidate,
      taskDirectories: [task],
      concurrency: 1,
      taskEnforcement: profile,
      modelCredentials: [
        {
          trial_id: attempt.trial_id,
          attempt: attempt.attempt,
          credential_env: 'TRIAL_MODEL_KEY',
          base_url: 'https://gateway.example/v1',
        },
      ],
      kubernetes: {
        kubeconfig: '/var/run/malm/kubeconfig',
        namespace: 'malm-rehearsal',
        image: 'registry.example/malm@sha256:' + 'c'.repeat(64),
        apparmor: 'required',
        controller_managed: true,
      },
    });

    expect(
      JSON.parse(await readFile(join(directory, 'malm-assignment.json'), 'utf8')),
    ).toStrictEqual(JSON.parse(await readFile(contract, 'utf8')));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('a controller e2b run writes only the settings its environment reads', async () => {
  const config = evalConfigSchema.parse(
    JSON.parse(await readFile(join(fixtures, 'semver-pass/eval.json'), 'utf8')),
  );
  const candidate = preparedEvalCandidateSchema.parse({
    kind: 'mcp-http',
    name: 'semver',
    url: 'https://example.invalid/mcp',
    identity: { name: 'semver' },
    inspection: { kind: 'mcp', tools: [] },
    runtime: {
      kind: 'docker',
      image: 'saved-image',
      image_id: 'sha256:' + 'a'.repeat(64),
      platform: 'linux/arm64',
      agent_installations: ['claude'],
      working_directory: '/workspace',
    },
  });
  const directory = await mkdtemp(join(tmpdir(), 'malm-e2b-provider-'));
  try {
    const attempts = enumerateTrials(config.evaluation_id, config);
    const task = join(directory, 'tasks', 'task');
    await mkdir(task, { recursive: true });
    const modelSecret = {
      name: 'malm-model-0000000000000000000000000000000000000000',
      host: 'api.anthropic.com',
      header: 'x-api-key',
    };
    await writeJobConfig({
      directory,
      workspaceDirectory: '/malm/workspace',
      attempts,
      evidenceDirectory: join(directory, 'evidence'),
      executionId: config.evaluation_id,
      config,
      candidate,
      taskDirectories: [task],
      concurrency: 1,
      taskEnforcement: profile,
      provider: { provider: 'e2b', sandbox_timeout_sec: 3600, labels, model_secret: modelSecret },
    });
    const job = harborEvaluationJobSchema.parse(
      JSON.parse(await readFile(join(directory, 'harbor-job.json'), 'utf8')),
    );
    if (!('type' in job.environment) || job.environment.type !== 'e2b') {
      throw new Error('A controller e2b run writes an e2b job environment.');
    }
    expect(job.environment.kwargs).toStrictEqual({
      malm_provider: { sandbox_timeout_sec: 3600, labels, model_secret: modelSecret },
    });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('a controller docker run keeps its bounded profile and Malm labels', async () => {
  const config = evalConfigSchema.parse(
    JSON.parse(await readFile(join(fixtures, 'semver-pass/eval.json'), 'utf8')),
  );
  const candidate = preparedEvalCandidateSchema.parse({
    kind: 'mcp-http',
    name: 'semver',
    url: 'https://example.invalid/mcp',
    identity: { name: 'semver' },
    inspection: { kind: 'mcp', tools: [] },
    runtime: {
      kind: 'docker',
      image: 'saved-image',
      image_id: 'sha256:' + 'a'.repeat(64),
      platform: 'linux/arm64',
      agent_installations: ['claude'],
      working_directory: '/workspace',
    },
  });
  const directory = await mkdtemp(join(tmpdir(), 'malm-docker-provider-'));
  try {
    const attempts = enumerateTrials(config.evaluation_id, config);
    const task = join(directory, 'tasks', 'task');
    await mkdir(task, { recursive: true });
    await writeJobConfig({
      directory,
      workspaceDirectory: '/malm/workspace',
      attempts,
      evidenceDirectory: join(directory, 'evidence'),
      executionId: config.evaluation_id,
      config,
      candidate,
      taskDirectories: [task],
      concurrency: 1,
      taskEnforcement: profile,
      provider: { provider: 'docker', sandbox_timeout_sec: 3600, labels },
    });
    const job = harborEvaluationJobSchema.parse(
      JSON.parse(await readFile(join(directory, 'harbor-job.json'), 'utf8')),
    );
    if (!('type' in job.environment) || job.environment.type !== 'docker') {
      throw new Error('A controller docker run writes a docker job environment.');
    }
    expect(job.environment.kwargs).toMatchObject({
      malm_task_enforcement: profile,
      malm_http_probe: 'https://example.invalid/mcp',
      malm_provider: { labels },
    });
    expect(job.environment.kwargs && 'malm_mcp_route' in job.environment.kwargs).toBe(false);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
