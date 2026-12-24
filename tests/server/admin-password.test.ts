import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, onTestFinished, test, vi } from 'vitest';
import { adminPasswordPath } from '../../apps/cli/src/server/api-key-file.ts';
import { printAdminPassword } from '../../apps/cli/src/server/commands.ts';

// An agent may run `server up` in a terminal of its own, so a terminal is not a person.
test('the admin password is never printed, even on a terminal', async () => {
  const home = await mkdtemp(join(tmpdir(), 'malm-password-'));
  onTestFinished(async () => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    await rm(home, { recursive: true, force: true });
  });
  vi.stubEnv('MALM_HOME', home);
  const written: string[] = [];
  for (const stream of [process.stdout, process.stderr]) {
    Object.defineProperty(stream, 'isTTY', { value: true, configurable: true });
    vi.spyOn(stream, 'write').mockImplementation((chunk) => {
      written.push(String(chunk));
      return true;
    });
  }
  const shown = await printAdminPassword({
    admin: { email: 'admin@malm.local', password: 'password-sentinel' },
    next: [],
  });
  expect(JSON.stringify(shown) + written.join('')).not.toContain('password-sentinel');
  expect(shown.next[0]).toContain(adminPasswordPath());
  expect(await readFile(adminPasswordPath(), 'utf8')).toBe('password-sentinel\n');
});
