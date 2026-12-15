import { appendFile, cp, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, vi } from 'vitest';
import { evaluationRuntimeFile } from '../../../runtime-file.ts';
import { claudeVersion } from '../../../agents/claude/installation.ts';
import { opencodeVersion } from '../../../agents/opencode/installation.ts';
import { providerReviewDefinition } from './definition.ts';

const agent = (kind: 'claude' | 'codex' | 'opencode', model = 'fixture-model') => ({
  kind,
  model,
  auth: { kind: 'api-key' as const, key_env: 'REVIEWER_KEY' },
});

test('the reviewer Dockerfile replays only allowed instructions and its identity follows the script', async () => {
  const { dockerfile, files, identity } = await providerReviewDefinition(agent('claude'));
  const instructions = dockerfile
    .replaceAll('\\\n', ' ')
    .split('\n')
    .filter((line) => line.length > 0)
    .map((line) => line.split(' ')[0]);

  expect(instructions[0]).toBe('FROM');
  expect(
    instructions
      .slice(1)
      .every((name) => ['COPY', 'RUN', 'ENV', 'WORKDIR', 'USER'].includes(name ?? '')),
  ).toBe(true);
  expect(dockerfile).toContain(claudeVersion);
  expect(Object.keys(files)).toContain('review-install.sh');

  const copy = await mkdtemp(join(tmpdir(), 'review-runtime-'));
  try {
    await cp(evaluationRuntimeFile('execution/review'), join(copy, 'execution/review'), {
      recursive: true,
    });
    await appendFile(join(copy, 'execution/review/provider/review-install.sh'), '# edit\n');
    vi.stubEnv('MALM_EVAL_RUNTIME_DIR', copy);
    expect((await providerReviewDefinition(agent('claude'))).identity).not.toBe(identity);
  } finally {
    vi.unstubAllEnvs();
    await rm(copy, { recursive: true, force: true });
  }
});

test('an opencode reviewer carries the locked submission tool dependencies', async () => {
  const claude = await providerReviewDefinition(agent('claude'));
  const opencode = await providerReviewDefinition(agent('opencode'));

  expect(claude.dockerfile).not.toContain('/opt/malm/reviewer-tools');
  expect(opencode.dockerfile).toContain('/opt/malm/reviewer-tools');
  expect(opencode.dockerfile).toContain(`"@opencode-ai/plugin":"${opencodeVersion}"`);
});
