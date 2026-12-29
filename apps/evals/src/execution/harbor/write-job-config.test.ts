import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readlink, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { enumerateTrials, evalConfigSchema } from '@malm/eval-contracts';
import { expect, test, vi } from 'vitest';
import { candidate, config } from '../rerun.fixture.ts';

vi.doMock('../../runtime-file.ts', () => ({
  evaluationRuntimeFile: (path: string) =>
    fileURLToPath(new URL(`../../${path.replace(/\.mjs$/u, '.ts')}`, import.meta.url)),
}));
const { writeJobConfig } = await import('./write-job-config.ts');

test('only an install that reads no trial secret goes into the SlashInfra environment', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'malm-install-snapshot-'));
  try {
    const project = join(directory, 'project');
    await mkdir(project);
    await symlink('missing', join(project, 'link'));
    await writeFile(join(project, 'tool'), '', { mode: 0o755 });
    const script = [
      '#!/bin/sh',
      'set -e',
      'here=$(dirname "$0")',
      'test -x "$here/upload/project/tool"',
      'test -L "$here/upload/project/link"',
      'cat "$here/upload/candidate.bin" >"$here/installed"',
      '',
    ].join('\n');
    await writeFile(join(directory, 'candidate.bin'), 'binary');
    const install = {
      script,
      sha256: createHash('sha256').update(script).digest('hex'),
      checked: true,
      commands: [],
      uploads: [
        { source: project, target: '/opt/malm/install/upload/project' },
        {
          source: join(directory, 'candidate.bin'),
          target: '/opt/malm/install/upload/candidate.bin',
        },
      ],
    };
    const environmentOf = async (name: string, env: Record<string, unknown>) => {
      const eval_ = evalConfigSchema.parse({ ...config, env: { ...config.env, ...env } });
      const task = join(directory, name);
      await writeJobConfig({
        directory,
        workspaceDirectory: directory,
        attempts: enumerateTrials('eval-test', eval_),
        evidenceDirectory: directory,
        executionId: 'eval-test',
        config: eval_,
        candidate: { ...candidate, install },
        provider: { provider: 'slashinfra', sandbox_timeout_sec: 600, labels: {} },
        taskDirectories: [task],
      });
      return join(task, 'environment');
    };

    const cached = await environmentOf('cached', {});
    expect(
      (await readFile(join(cached, 'Dockerfile'), 'utf8')).split(
        '\n# candidate install\nUSER root\n',
      )[1],
    ).toBe(
      [
        'RUN mkdir -p /opt/malm/install/upload',
        'COPY malm-install/install.sh /opt/malm/install/install.sh',
        "COPY malm-install/upload-0 '/opt/malm/install/upload/project'",
        "COPY malm-install/upload-1 '/opt/malm/install/upload/candidate.bin'",
        "RUN chown -R malm: /opt/malm/install/install.sh '/opt/malm/install/upload/project' '/opt/malm/install/upload/candidate.bin'",
        'RUN sh /opt/malm/install/install.sh 2>&1',
        'USER malm',
        '',
      ].join('\n'),
    );
    expect(await readlink(join(cached, 'malm-install', 'upload-0', 'link'))).toBe('missing');

    const secret = await environmentOf('secret', { APP_TOKEN: { secret: 'app-token' } });
    expect(await readFile(join(secret, 'Dockerfile'), 'utf8')).not.toContain('# candidate install');
    await expect(readFile(join(secret, 'malm-install', 'install.sh'))).rejects.toThrow('ENOENT');

    // The other half: the SlashInfra driver reads what was just written. CI's Harbor job sets this.
    const python = process.env['MALM_TEST_HARBOR_PYTHON'];
    if (python) {
      const driver = 'test_slashinfra_environment.SlashInfraTest';
      const { stderr } = await promisify(execFile)(
        python,
        ['-m', 'unittest', `${driver}.test_the_install_that_typescript_writes_is_cached`],
        {
          cwd: fileURLToPath(new URL('tests', import.meta.url)),
          env: { ...process.env, MALM_TEST_CACHED_TASKS: directory },
        },
      );
      expect(stderr).toMatch(/Ran 1 test.*\n\nOK\n$/su);
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
