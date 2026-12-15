import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { config } from '../rerun.fixture.ts';
import { prepareExecutionEnvironment } from './environment.ts';

test('the runtime child redacts each token of a delivered plan login by value', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'malm-assigned-environment-'));
  const login = join(directory, 'chatgpt-auth.json');
  const whole = JSON.stringify({
    auth_mode: 'chatgpt',
    tokens: { access_token: 'access-sentinel', account_id: 'acct-1234' },
  });
  await writeFile(login, whole + '\n');
  try {
    const { secrets } = await prepareExecutionEnvironment(directory, config, {
      attempts: [],
      assigned: {},
      planLogins: [{ file: login }],
    });
    expect(secrets).toStrictEqual(expect.arrayContaining([whole, 'access-sentinel']));
    // Labels are not secrets: records legitimately say `chatgpt-plan`.
    expect(secrets).not.toContain('chatgpt');
    expect(secrets).not.toContain('acct-1234');
  } finally {
    await rm(directory, { recursive: true });
  }
});
