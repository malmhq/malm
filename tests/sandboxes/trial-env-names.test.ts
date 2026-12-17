import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, vi } from 'vitest';
import { isJsonObject, sandboxProfiles, sha256 } from '@malm/contracts';
import { enumerateTrials, hostedEvalConfigSchema, trialEnvCarrier } from '@malm/eval-contracts';
import { runtimeProviderEnvironment } from '../../apps/api/src/evals/executions/controller/runtime/assignment.ts';
import { prepareExecutionEnvironment } from '../../apps/evals/src/execution/assigned/environment.ts';
import { evalMcpForwarderComposeSchema } from '../../apps/evals/src/execution/proxies/forwarder-compose.schema.ts';
import { harborEvaluationJobSchema } from '../../apps/evals/src/execution/harbor/schemas/harbor-evaluation-job.schema.ts';
import { candidate, config } from '../../apps/evals/src/execution/rerun.fixture.ts';
import { setupEnvironmentNames } from '../../apps/evals/src/preparation/install/install-plan.ts';

vi.doMock('../../apps/evals/src/runtime-file.ts', () => ({
  evaluationRuntimeFile: (path: string) =>
    fileURLToPath(
      new URL(`../../apps/evals/src/${path.replace(/\.mjs$/u, '.ts')}`, import.meta.url),
    ),
}));
const { writeJobConfig } =
  await import('../../apps/evals/src/execution/harbor/write-job-config.ts');
const { writeScenarioTasks } =
  await import('../../apps/evals/src/execution/harbor/write-scenario-tasks.ts');

/** Resolve `${NAME}` and `${NAME:?}` from the launcher's environment, as Harbor and Compose do. */
const resolve = (template: string, launcher: Record<string, string | undefined>) =>
  template.replaceAll(/\$\{([A-Za-z_][A-Za-z0-9_]*)(?::\?)?\}/gu, (_match, name: string) => {
    const value = launcher[name];
    expect.assert(value !== undefined, `${name} is missing from the launcher environment`);
    return value;
  });

type Written = {
  toml: string;
  compose: ReturnType<typeof evalMcpForwarderComposeSchema.parse>;
  job: ReturnType<typeof harborEvaluationJobSchema.parse>;
};

/** What each sandbox path resolves for one trial name: the task file, the compose file and each agent's install. */
const sandboxValues = (
  name: string,
  { toml, compose, job }: Written,
  launcher: Record<string, string | undefined>,
) => {
  const template = new RegExp(`"${name}" = "([^"]+)"`, 'u').exec(toml)?.[1];
  expect.assert(template !== undefined);
  const installed = job.agents.map((agent) => {
    const install = agent.kwargs['malm_install'];
    expect.assert(isJsonObject(install) && isJsonObject(install['env_carriers']));
    const carrier = install['env_carriers'][name];
    expect.assert(typeof carrier === 'string');
    return launcher[carrier];
  });
  return [
    resolve(template, launcher),
    resolve(compose.services.main.environment?.[name] ?? '', launcher),
    ...installed,
  ];
};

test.each(Object.values(sandboxProfiles))(
  'the $name sandbox gets a trial secret named like its credential and the driver keeps its own',
  async (profile) => {
    const names = [...profile.credentials.map(({ name }) => name), 'CUSTOMER_TOKEN'];
    const trialValue = (name: string) => `trial-value-of-${name}`;
    const providerValue = (name: string) => `provider-value-of-${name}`;
    const eval_ = hostedEvalConfigSchema.parse({
      ...config,
      env: {
        ...config.env,
        ...Object.fromEntries(names.map((name) => [name, { secret: 'trial-secret' }])),
      },
    });
    const [attempt] = enumerateTrials('eval-test', eval_);
    expect.assert(attempt);
    // The controller: every trial value under its carrier, provider credentials under native names.
    const assigned = runtimeProviderEnvironment({
      first: { targets: { environment: Object.fromEntries(names.map((n) => [n, trialValue(n)])) } },
      members: new Map([
        [
          attempt.trial_id,
          { credential: 'TRIAL_MODEL_KEY', modelName: 'FIRST_KEY', model: { nonce: 'nonce' } },
        ],
      ]),
      provider: {
        ...(profile.keepsKeyOut ? {} : { deliveredModelKey: 'delivered-model-key' }),
        name: profile.name,
        labels: {},
        credentials: Object.fromEntries(
          profile.credentials.map(({ name }) => [name, providerValue(name)]),
        ),
      },
    });
    const directory = await mkdtemp(join(tmpdir(), 'malm-trial-env-'));
    try {
      // The evaluator: Harbor's launcher gets carriers, never the trial's own names.
      const prepared = await prepareExecutionEnvironment(directory, eval_, {
        attempts: [attempt],
        assigned,
        modelCredentials: [
          {
            trial_id: attempt.trial_id,
            attempt: 1,
            credential_env: 'TRIAL_MODEL_KEY',
            base_url: 'https://proxy.invalid',
          },
        ],
      });
      const launcher = prepared.hostEnvironment;
      for (const name of names) {
        expect(launcher[trialEnvCarrier(name)]).toBe(trialValue(name));
        expect(launcher[name]).toBe(
          profile.credentials.some((credential) => credential.name === name)
            ? providerValue(name)
            : undefined,
        );
        expect(prepared.secrets).toContain(trialValue(name));
      }
      expect(launcher['TRIAL_MODEL_KEY']).toBe(
        profile.keepsKeyOut ? 'nonce' : 'delivered-model-key',
      );
      expect(prepared.secrets).toContain('nonce');
      expect(launcher['FIRST_KEY']).toBeUndefined();
      // The writers: each sandbox path names the trial's variable from its carrier.
      const [task] = await writeScenarioTasks({
        directory,
        evaluationDirectory: directory,
        preparationEvidenceDirectory: join(directory, 'evidence'),
        config: eval_,
        candidate,
        provider: true,
        environmentNames: setupEnvironmentNames(eval_),
      });
      expect.assert(task);
      await mkdir(join(task, 'environment'), { recursive: true });
      await writeJobConfig({
        directory,
        workspaceDirectory: directory,
        attempts: [attempt],
        evidenceDirectory: directory,
        executionId: 'eval-test',
        config: eval_,
        candidate: {
          ...candidate,
          install: {
            script: 'true',
            sha256: sha256(new TextEncoder().encode('true')),
            checked: true,
            commands: [],
            uploads: [],
          },
        },
        taskDirectories: [task],
      });
      const toml = await readFile(join(task, 'task.toml'), 'utf8');
      const compose = evalMcpForwarderComposeSchema.parse(
        JSON.parse(await readFile(join(task, 'environment/docker-compose.yaml'), 'utf8')),
      );
      const job = harborEvaluationJobSchema.parse(
        JSON.parse(await readFile(join(directory, 'harbor-job.json'), 'utf8')),
      );
      for (const name of names) {
        expect(new Set(sandboxValues(name, { toml, compose, job }, launcher))).toStrictEqual(
          new Set([trialValue(name)]),
        );
      }
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  },
);
