import { readFile } from 'node:fs/promises';
import { expect, test } from 'vitest';
import { claudeVersion } from '../../../agents/claude/installation.ts';
import { codexVersion } from '../../../agents/codex/installation.ts';
import { opencodeVersion } from '../../../agents/opencode/installation.ts';
import { evaluationRuntimeFile } from '../../../runtime-file.ts';
import { providerReviewDefinition } from './definition.ts';

const agent = (kind: 'claude' | 'codex' | 'opencode', model = 'fixture-model') => ({
  kind,
  model,
  auth: { kind: 'api-key' as const, key_env: 'REVIEWER_KEY' },
});

test('the provider reviewer builds one stage from the same pinned Python base', async () => {
  const review = await readFile(
    evaluationRuntimeFile('execution/review/runtime/review.Dockerfile'),
    'utf8',
  );
  const pinned =
    /mirror\.gcr\.io\/library\/python:[^@\s]+@sha256:[a-f0-9]{64}/u.exec(review)?.[0] ?? '';

  for (const kind of ['claude', 'codex', 'opencode'] as const) {
    const { dockerfile, files } = await providerReviewDefinition(agent(kind));

    // E2B builds a single stage, so the reviewer's image stages are composed directly.
    expect(dockerfile.match(/^FROM /gmu)).toHaveLength(1);
    expect(dockerfile.startsWith(`FROM ${pinned}\n`)).toBe(true);
    expect(dockerfile).not.toContain('runtime-base AS');
    expect(Object.keys(files).toSorted()).toStrictEqual([
      `install-${kind}.sh`,
      'model-proxy.py',
      'opencode_backend.py',
      'review-adapter.py',
    ]);
    expect(dockerfile).toContain(
      'COPY review-adapter.py model-proxy.py opencode_backend.py /opt/malm/',
    );
    expect(dockerfile).toContain('harbor-rewardkit==0.2.3');
    expect(dockerfile.trimEnd().endsWith('USER malm')).toBe(true);
  }
});

test('each reviewer kind installs its own pinned client', async () => {
  const versions = { claude: claudeVersion, codex: codexVersion, opencode: opencodeVersion };
  for (const kind of ['claude', 'codex', 'opencode'] as const) {
    const { dockerfile, files } = await providerReviewDefinition(
      agent(kind, 'anthropic/claude-sonnet-5-5'),
    );
    expect(dockerfile).toContain(`RUN bash /tmp/malm/install-${kind}.sh`);
    expect(files[`install-${kind}.sh`]).toContain(versions[kind]);
    expect(files[`install-${kind}.sh`]).toContain(`/usr/local/bin/${kind}`);
  }
});

test('an opencode reviewer carries the locked submission tool dependencies', async () => {
  const claude = await providerReviewDefinition(agent('claude'));
  const opencode = await providerReviewDefinition(agent('opencode'));

  expect(claude.dockerfile).not.toContain('/opt/malm/reviewer-tools');
  expect(opencode.dockerfile).toContain('/opt/malm/reviewer-tools');
  expect(opencode.dockerfile).toContain(`"@opencode-ai/plugin":"${opencodeVersion}"`);
});
