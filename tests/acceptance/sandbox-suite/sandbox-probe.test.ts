import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, test, vi } from 'vitest';

import {
  executionFilter,
  keyProbeScript,
  parseContainerNames,
  probeProviderKey,
  providerProbeShell,
} from './sandbox-probe.ts';

const provider = vi.hoisted(() => ({ connect: vi.fn() }));
vi.mock('e2b', () => ({ Sandbox: { connect: provider.connect } }));

const digestOf = (value: string) => createHash('sha256').update(value, 'utf8').digest('hex');

const runProbe = (digest: string, root: string): string =>
  execFileSync('sh', ['-c', keyProbeScript, 'malm-probe', digest, root], {
    encoding: 'utf8',
  }).trim();

const withEnviron = async (
  contents: readonly string[],
  action: (root: string) => void | Promise<void>,
) => {
  const root = await mkdtemp(join(tmpdir(), 'sandbox-suite-probe-'));
  try {
    await mkdir(join(root, '4242'));
    await writeFile(join(root, '4242', 'environ'), Buffer.from(contents.join('\0') + '\0'));
    await action(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
};

test('the probe finds a delivered key value and prints only the verdict', async () => {
  await withEnviron(['PATH=/bin', 'MODEL_KEY=s3cret'], (root) => {
    expect(runProbe(digestOf('s3cret'), root)).toBe('found');
    expect(runProbe(digestOf('other'), root)).toBe('clear');
  });
});

test('the probe keeps globbing off while splitting values', async () => {
  await withEnviron(['PATH=/bin', 'PATTERN=*.ts', 'MODEL_KEY=s3cret'], (root) => {
    expect(runProbe(digestOf('s3cret'), root)).toBe('found');
    expect(runProbe(digestOf('*.ts'), root)).toBe('found');
  });
});

test('the probe reports clear when no process carries the value', async () => {
  await withEnviron(['PATH=/bin'], (root) => {
    expect(runProbe(digestOf('s3cret'), root)).toBe('clear');
  });
});

test('one container name per line, and no names at all when nothing runs', () => {
  expect(parseContainerNames('malm-trial-one\nmalm-trial-two\n')).toStrictEqual([
    'malm-trial-one',
    'malm-trial-two',
  ]);
  expect(parseContainerNames('  \n\n')).toStrictEqual([]);
});

test('the container filter names the execution under test', () => {
  expect(executionFilter('execution-123')).toBe('label=com.malm.evaluation-run=execution-123');
});

test('the probe fails rather than reporting clear when it can read no environment', async () => {
  const root = await mkdtemp(join(tmpdir(), 'sandbox-suite-probe-'));
  try {
    const result = spawnSync('sh', ['-c', keyProbeScript, 'malm-probe', digestOf('x'), root], {
      encoding: 'utf8',
    });
    expect(result.status).toBe(3);
    expect(result.stdout.trim()).toBe('no-environ');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('the provider probe leaves the digest as the first script argument', async () => {
  const run = vi.fn();
  provider.connect.mockResolvedValue({ commands: { run } });
  const digest = digestOf('s3cret');

  run.mockResolvedValue({ stdout: 'clear', exitCode: 0 });
  await expect(probeProviderKey('provider-key', 'sandbox-1', digest)).resolves.toStrictEqual({
    kind: 'measured',
    found: false,
  });
  expect(provider.connect).toHaveBeenCalledWith('sandbox-1', { apiKey: 'provider-key' });
  expect(run).toHaveBeenCalledWith(digest, {
    shell: providerProbeShell,
    user: 'root',
    timeoutMs: 60_000,
  });
  // E2B runs [...shell arguments, command] and sh reads the digest as $1; the
  // sentinel keeps `$0` occupied so the digest can never land there instead.
  expect([...providerProbeShell.slice(1), digest].slice(-2)).toStrictEqual(['malm-probe', digest]);

  run.mockResolvedValue({ stdout: 'found', exitCode: 0 });
  await expect(probeProviderKey('provider-key', 'sandbox-1', digest)).resolves.toStrictEqual({
    kind: 'measured',
    found: true,
  });
});
