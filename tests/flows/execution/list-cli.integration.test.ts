import { beforeAll, describe, expect, test } from 'vitest';
import { jsonObjectSchema, parseJson } from '@malm/contracts';
import { dbUrl, runCli } from '../../support/disposable-postgres.fixture.ts';
import { apiKey, config, id, useActionsSuite } from './actions.fixture.ts';

describe.skipIf(!dbUrl)('eval and execution list through the real CLI and API', () => {
  const suite = useActionsSuite();
  let origin = '';
  beforeAll(async () => {
    origin = await suite.listen();
  });
  const cli = async (args: string[]) => {
    const result = await runCli(origin, args, {
      env: { PATH: process.env['PATH'], MALM_API_KEY: apiKey },
    });
    expect(result.code, result.stdout || result.stderr).toBe(0);
    return jsonObjectSchema.parse(parseJson(result.stdout.trim().split('\n').at(-1) ?? ''));
  };

  test('eval list --search prints the summary fields', async () => {
    const { data } = await cli(['eval', 'list', '--search', config.name.slice(0, 4)]);
    expect(data).toMatchObject({
      items: [{ id: config.evaluation_id, name: config.name, scenario_count: 1 }],
      next_cursor: null,
    });
  });

  test('execution list --status prints the summary fields', async () => {
    await suite.insertExecution({ execution: id(30), request: id(130), status: 'cancelled' });
    await suite.insertExecution({ execution: id(31), request: id(131), status: 'queued' });
    const { data } = await cli(['execution', 'list', '--status', 'cancelled']);
    expect(data).toMatchObject({
      items: [{ id: id(30), status: 'cancelled', evaluation_name: config.name }],
      next_cursor: null,
    });
  });
});
