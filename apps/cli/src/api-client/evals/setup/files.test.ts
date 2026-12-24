import { createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { openInputs } from './files.ts';

test('an input with an executable bit is described as executable, so a plugin hook keeps it', async () => {
  const root = await mkdtemp(join(tmpdir(), 'malm-inputs-'));
  try {
    await writeFile(join(root, 'check.sh'), 'x', { mode: 0o755 });
    await writeFile(join(root, 'notes.md'), 'x', { mode: 0o644 });
    const files = await openInputs(root, ['check.sh', 'notes.md']);
    await Promise.all(files.map((item) => item.file.close()));
    const sha256 = createHash('sha256').update('x').digest('hex');
    expect(files.map((item) => item.descriptor)).toStrictEqual([
      { path: 'check.sh', bytes: 1, sha256, executable: true },
      { path: 'notes.md', bytes: 1, sha256 },
    ]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('only the named packed package may have a name that reads as a credential', async () => {
  const root = await mkdtemp(join(tmpdir(), 'malm-inputs-'));
  try {
    const packed = 'acme-auth-cli-1.0.0.tgz';
    const other = 'token-counter-1.0-py3-none-any.whl';
    await writeFile(join(root, packed), 'x');
    await writeFile(join(root, other), 'x');
    const [opened] = await openInputs(root, [packed], { packed });
    await opened?.file.close();
    expect(opened?.descriptor.path).toBe(packed);
    await expect(openInputs(root, [other], { packed })).rejects.toMatchObject({
      code: 'INPUT_FORBIDDEN',
    });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
