import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, vi } from 'vitest';
import { snapshotProject } from '../projects/snapshot-project.ts';
import { fetchPublicGitCheckout } from './git-repository.ts';

const revision = 'a'.repeat(40);

vi.mock('../provider/sandbox.ts', () => ({
  runProviderPreparation: async (_provider: unknown, { directory }: { directory: string }) => {
    await mkdir(join(directory, 'checkout/plugin/skills'), { recursive: true });
    await mkdir(join(directory, 'checkout/clean'));
    await writeFile(join(directory, 'checkout/plugin/skills/SKILL.md'), 'skill');
    await writeFile(join(directory, 'checkout/clean/SKILL.md'), 'skill');
    await writeFile(join(directory, 'checkout.skipped.json'), '["plugin/skills/alias"]');
    return { revision };
  },
}));

test('a symlink the provider download skipped is refused only where it is selected', async () => {
  const checkout = await fetchPublicGitCheckout({
    url: 'https://example.com/plugin.git',
    revision,
    preparationDirectory: await mkdtemp(join(tmpdir(), 'malm-git-')),
    provider: {
      provider: 'slashinfra',
      sandbox_timeout_sec: 600,
      labels: {},
      key_file: '/unused',
      session_id: '00000000-0000-4000-8000-000000000001',
      python: 'python3',
    },
  });
  await expect(snapshotProject(join(checkout, 'plugin'), undefined)).rejects.toThrow(
    'Project path skills/alias is a symlink.',
  );
  const clean = await snapshotProject(join(checkout, 'clean'), undefined);
  expect(clean.files.map(({ path }) => path)).toStrictEqual(['SKILL.md']);
});
