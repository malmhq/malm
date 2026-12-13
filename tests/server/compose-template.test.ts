import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { describe, expect, test } from 'vitest';
import {
  composeEnvSchema,
  composeTemplateSchema,
} from '../../apps/cli/src/server/compose/compose.schema.ts';
import { executionControllerConfigSchema } from '../../apps/api/src/evals/executions/controller/config.schema.ts';

const template = fileURLToPath(new URL('../../infra/compose/', import.meta.url));

const composeSource = () => readFile(join(template, 'compose.yaml'), 'utf8');

/** The values `up` writes for the placeholders; only the shapes matter here. */
const placeholderValues: Record<string, string> = {
  MALM_HOME: '/Users/person/.malm',
  MALM_CONTROLLER_ID: '60000000-0000-4000-8000-000000000001',
  MALM_CONTROLLER_DATABASE_PASSWORD: 'fixture-db-password',
  MALM_OBJECT_STORE_ACCESS_KEY_ID: 'fixture-access-key',
  MALM_OBJECT_STORE_SECRET_ACCESS_KEY: 'fixture-storage-password',
  MALM_RUNTIME_SHA256: 'a'.repeat(64),
};

const interpolate = (value: string) =>
  value.replaceAll(/\$\{([A-Z0-9_]+)\}/gu, (_match, name: string) => {
    const resolved = placeholderValues[name];
    if (resolved === undefined) {
      throw new Error(`No fixture value for ${name}.`);
    }
    return resolved;
  });

const composeTemplate = async () => composeTemplateSchema.parse(parse(await composeSource()));

/** Every `${NAME}` the project interpolates, which `malm.env` must therefore hold. */
const placeholders = (source: string): string[] =>
  [...new Set([...source.matchAll(/\$\{([A-Z0-9_]+)\}/gu)].map((match) => match[1] ?? ''))].sort();

describe('the compose project the CLI renders', () => {
  test('parses, and names the project the CLI passes', async () => {
    await expect(composeTemplate()).resolves.toMatchObject({ name: 'malm-server' });
    const source = await composeSource();
    const services = [
      ...source.slice(0, source.indexOf('\nvolumes:')).matchAll(/^ {2}([a-z-]+):$/gmu),
    ]
      .map((match) => match[1] ?? '')
      .sort();
    expect(services).toStrictEqual([
      'api',
      'controller',
      'controller-state',
      'database-roles',
      'migrate',
      'object-store',
      'postgresql',
      'report-publisher',
    ]);
  });

  test('interpolates only values the CLI schema provides', async () => {
    const provided = new Set(Object.keys(composeEnvSchema.shape));
    const missing = placeholders(await composeSource()).filter((name) => !provided.has(name));
    expect(missing).toStrictEqual([]);
  });

  test('starts the object store through its own entrypoint', async () => {
    const parsed = await composeTemplate();
    // The image entrypoint execs `weed`, so a command naming it again would fail.
    expect(parsed.services['object-store'].command[0]).toBe('mini');
  });

  test('mounts the Docker socket, MALM_HOME and the local preparation root into the controller', async () => {
    const parsed = await composeTemplate();
    expect(parsed.services.controller.volumes).toContain(
      '${MALM_DOCKER_SOCKET}:/var/run/docker.sock',
    );
    expect(parsed.services.controller.volumes).toContain('${MALM_HOME}:${MALM_HOME}');
    // Local preparation stages and bind-mounts its install check here, so the
    // one-shot controller-state service creates the fixed work root.
    expect(parsed.services.controller.volumes).toContain(
      '${MALM_HOME}/server/controller/work:/var/lib/malm/work',
    );
  });

  test('boots from its shipped environment without Kubernetes settings', async () => {
    const environment = Object.fromEntries(
      Object.entries((await composeTemplate()).services.controller.environment ?? {}).map(
        ([name, value]) => [name, interpolate(value)],
      ),
    );
    const config = executionControllerConfigSchema.parse({
      ...environment,
      // Set by the controller image, not the project (apps/api/controller.Dockerfile).
      CONTROLLER_PYTHON: '/opt/malm/runtime/harbor-0.22.0/.venv/bin/python',
      CONTROLLER_RUNTIME_DIRECTORY: '/opt/malm/eval',
    });
    expect(config.CONTROLLER_ADMISSION_ENABLED).toBe('1');
    expect(environment).not.toHaveProperty('CONTROLLER_COMPUTE_IMAGE');
    expect(environment).not.toHaveProperty('CONTROLLER_KUBECONFIG');
  });
  test('keeps the database init script readable by the Postgres container', async () => {
    const script = join(template, 'postgres-init/010-runtime-role.sh');
    const contents = await readFile(script, 'utf8');
    expect(contents).toContain('CREATE ROLE malm_api');
    const roles = await readFile(join(template, 'database-roles.sql'), 'utf8');
    for (const role of ['malm_api', 'malm_operator', 'malm_auth', 'malm_controller']) {
      expect(roles).toContain(`ALTER ROLE ${role} LOGIN`);
    }
  });
});
