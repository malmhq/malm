import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { config } from '../rerun.fixture.ts';
import { prepareExecutionEnvironment } from './environment.ts';

test('the runtime child redacts each token of a delivered plan login by value', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'malm-assigned-environment-'));
  const login = join(directory, 'chatgpt-auth.json');
  const whole = JSON.stringify({ tokens: { access_token: 'access-sentinel' } });
  await writeFile(login, whole + '\n');
  try {
    const { secrets } = await prepareExecutionEnvironment(directory, config, [], {}, undefined, [
      { file: login },
    ]);
    expect(secrets).toStrictEqual(expect.arrayContaining([whole, 'access-sentinel']));
  } finally {
    await rm(directory, { recursive: true });
  }
});
