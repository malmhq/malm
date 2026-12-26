import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';
import { parseJson } from '@malm/contracts';
import { executeReview } from './execute-review.ts';

/** A fake Docker: it records every call and keeps the request the adapter would read. */
const fakeDocker = (record: string) => `#!${process.execPath}
const fs = require('node:fs');
const args = process.argv.slice(2);
fs.appendFileSync('${record}/calls', args.join(' ') + '\\n');
const mount = args.find((argument) => argument.includes('/request,') || argument.includes('/request:'));
if (mount) {
  const source = mount.match(/(\\/[^,:=]*\\/request)/)[1];
  fs.copyFileSync(source + '/request.json', '${record}/request.json');
}
if (args[0] === 'wait') console.log('0');
if (args[0] === 'logs') console.log(JSON.stringify({ status: 'completed', output: '{}', usage: {}, error: null }));
`;

let directory = '';
afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(directory, { recursive: true, force: true });
});

test('an OpenCode Go reviewer is asked for the opencode-go model, key and host', async () => {
  directory = await mkdtemp(join(tmpdir(), 'malm-review-fake-'));
  await writeFile(join(directory, 'docker'), fakeDocker(directory));
  await chmod(join(directory, 'docker'), 0o755);
  vi.stubEnv('PATH', `${directory}${delimiter}${process.env['PATH'] ?? ''}`);
  const snapshot = join(directory, 'snapshot');
  await mkdir(snapshot);

  await executeReview({
    runtime: { image_id: 'image', client_version: '1.0.0', rewardkit_version: '0.2.3' },
    reviewer: {
      harness: 'opencode',
      model: 'zai/glm-5',
      host: 'opencode-go',
      auth: { kind: 'api-key', key_env: 'OPENCODE_API_KEY' },
    },
    snapshot,
    prompt: 'review',
    schema: {},
    credential: 'fixture-key',
    scratchRoot: join(directory, 'scratch'),
  });

  const calls = await readFile(join(directory, 'calls'), 'utf8');
  expect(parseJson(await readFile(join(directory, 'request.json'), 'utf8'))).toMatchObject({
    agent: 'opencode',
    model: 'opencode-go/glm-5',
  });
  expect(calls).toContain('OPENCODE_API_KEY');
  expect(calls).toContain('opencode.ai');
});
