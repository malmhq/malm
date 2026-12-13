import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, vi } from 'vitest';
import {
  enumerateTrials,
  evalConfigSchema,
  preparedEvalCandidateSchema,
  type taskEnforcementSchema,
} from '@malm/eval-contracts';
import type { z } from 'zod';
import { writeJobConfig } from './harbor/write-job-config.ts';
import { writeScenarioTasks } from './harbor/write-scenario-tasks.ts';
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

/**
 * The provider writes one image definition per task. A source test run has no
 * compiled runtime assets, so the helper supplies the two recipes and the files
 * the definition copies, exactly as a sealed release ships them.
 */
const withProviderRuntime = async <T>(action: () => Promise<T>): Promise<T> => {
  const runtime = await mkdtemp(join(tmpdir(), 'malm-provider-runtime-'));
  vi.stubEnv('MALM_EVAL_RUNTIME_DIR', runtime);
  try {
    await mkdir(join(runtime, 'preparation', 'runtime'), { recursive: true });
    for (const file of ['runtime-base.Dockerfile', 'agents.Dockerfile']) {
      await copyFile(
        join(import.meta.dirname, '../preparation/runtime', file),
        join(runtime, 'preparation', 'runtime', file),
      );
    }
    await mkdir(join(runtime, 'evidence', 'cli-recorder'), { recursive: true });
    await writeFile(join(runtime, 'evidence', 'cli-recorder', 'cli-recorder.mjs'), '// recorder\n');
    await mkdir(join(runtime, 'execution', 'debrief'), { recursive: true });
    await copyFile(
      join(import.meta.dirname, '../execution/debrief/feedback-prompt.md'),
      join(runtime, 'execution', 'debrief', 'feedback-prompt.md'),
    );
    await mkdir(join(runtime, 'preparation', 'interfaces', 'mcp-readiness'), { recursive: true });
    await writeFile(
      join(runtime, 'preparation', 'interfaces', 'mcp-readiness', 'inspect-http.mjs'),
      '// readiness\n',
    );
    return await action();
  } finally {
    vi.unstubAllEnvs();
    await rm(runtime, { recursive: true, force: true });
  }
};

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
    await withProviderRuntime(() =>
      writeJobConfig({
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
      }),
    );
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

test('an e2b task carries the one shared image and the trial secret names', async () => {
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
  const directory = await mkdtemp(join(tmpdir(), 'malm-e2b-environment-'));
  try {
    await withProviderRuntime(async () => {
      const [task] = await writeScenarioTasks({
        directory,
        evaluationDirectory: directory,
        preparationEvidenceDirectory: join(directory, 'evidence'),
        config,
        candidate,
        provider: true,
        environmentNames: ['EVAL_TOKEN'],
      });
      if (task === undefined) {
        throw new Error('The provider task was not written.');
      }
      await writeJobConfig({
        directory,
        workspaceDirectory: '/malm/workspace',
        attempts: enumerateTrials(config.evaluation_id, config),
        evidenceDirectory: join(directory, 'evidence'),
        executionId: config.evaluation_id,
        config,
        candidate,
        taskDirectories: [task],
        concurrency: 1,
        taskEnforcement: profile,
        provider: {
          provider: 'e2b',
          sandbox_timeout_sec: 3600,
          labels,
          model_secret: { name: 'malm-model', host: 'api.anthropic.com', header: 'x-api-key' },
        },
      });
      // One definition for every evaluation: the provider builds this image once.
      const dockerfile = await readFile(join(task, 'environment', 'Dockerfile'), 'utf8');
      expect(dockerfile.startsWith('FROM mirror.gcr.io/library/node:')).toBe(true);
      expect(dockerfile).not.toContain('COPY --from=');
      expect(await readFile(join(task, 'environment', 'cli-recorder.mjs'), 'utf8')).toBe(
        '// recorder\n',
      );
      // No compose file: it carries the run's labels, which would give every
      // evaluation its own image.
      await expect(
        readFile(join(task, 'environment', 'docker-compose.yaml'), 'utf8'),
      ).rejects.toThrow('ENOENT');
      const taskToml = await readFile(join(task, 'task.toml'), 'utf8');
      expect(taskToml).not.toContain('docker_image');
      expect(taskToml).toContain('workdir = "/workspace"');
      // The sandbox resolves these names from the launcher's environment, so
      // every command the agent runs holds the trial's own secrets.
      expect(taskToml).toContain('env = { "EVAL_TOKEN" = "${EVAL_TOKEN}" }');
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
    const task = join(directory, 'tasks', 'task');
    await mkdir(task, { recursive: true });
    await writeJobConfig({
      directory,
      workspaceDirectory: '/malm/workspace',
      attempts: enumerateTrials(config.evaluation_id, config),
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
    // Local Docker reaches an MCP server through its own forwarder, never a route here.
    expect(job.environment.kwargs && 'malm_mcp_route' in job.environment.kwargs).toBe(false);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
