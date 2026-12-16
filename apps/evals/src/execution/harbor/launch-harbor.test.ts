import { cp, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';
import { evaluationRuntimeFile } from '../../runtime-file.ts';
import { copyRuntimeFiles } from './launch-harbor.ts';

// The compiled programs only exist in a built runtime; the Python files are the subject.
const compiled = [
  'execution/secrets/files.mjs',
  'execution/proxies/mcp-forwarder.mjs',
  'execution/proxies/http-mcp-forwarder.mjs',
  'agents/codex/mcp-readiness.mjs',
];
const directories: string[] = [];
afterEach(async () => {
  vi.unstubAllEnvs();
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true })));
});

test('the job directory holds the generic module the registry loads beside itself', async () => {
  const runtime = await mkdtemp(join(tmpdir(), 'malm-runtime-'));
  const job = await mkdtemp(join(tmpdir(), 'malm-job-'));
  directories.push(runtime, job);
  await cp(evaluationRuntimeFile('execution/harbor'), join(runtime, 'execution/harbor'), {
    recursive: true,
  });
  for (const file of compiled) {
    await mkdir(dirname(join(runtime, file)), { recursive: true });
    await writeFile(join(runtime, file), '');
  }
  vi.stubEnv('MALM_EVAL_RUNTIME_DIR', runtime);

  await copyRuntimeFiles(job);

  const registry = await readFile(join(job, 'harbor-providers.py'), 'utf8');
  const generic = /GENERIC_FILE = '([^']+)'/u.exec(registry)?.[1] ?? '';
  expect(generic).toBe('harbor-generic-environment.py');
  await expect(stat(join(job, generic))).resolves.toBeDefined();
});
