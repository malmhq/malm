import { appendFile, cp, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, vi } from 'vitest';
import { claudeVersion } from '../../../agents/claude/installation.ts';
import { codexVersion } from '../../../agents/codex/installation.ts';
import { opencodeVersion } from '../../../agents/opencode/installation.ts';
import { evalAgentSchema } from '@malm/eval-contracts';
import { evaluationRuntimeFile } from '../../../runtime-file.ts';
import { reviewRuntimeRecipe } from '../runtime/prepare-runtime.ts';
import { providerReviewDefinition } from './definition.ts';

const labs = { claude: 'anthropic', codex: 'openai', opencode: 'deepseek' };
const agent = (harness: keyof typeof labs) =>
  evalAgentSchema.parse({
    harness,
    model: `${labs[harness]}/fixture-model`,
    auth: { kind: 'api-key', key_env: 'REVIEWER_KEY' },
  });

test('the reviewer Dockerfile replays only allowed instructions and its identity follows the script', async () => {
  const { dockerfile } = await providerReviewDefinition(agent('claude'));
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

  const before = (await reviewRuntimeRecipe(agent('claude'))).image;
  const copy = await mkdtemp(join(tmpdir(), 'review-runtime-'));
  try {
    for (const directory of ['execution/review', 'preparation/runtime']) {
      await cp(evaluationRuntimeFile(directory), join(copy, directory), { recursive: true });
    }
    await appendFile(join(copy, 'execution/review/provider/review-install.sh'), '# edit\n');
    vi.stubEnv('MALM_EVAL_RUNTIME_DIR', copy);
    expect((await reviewRuntimeRecipe(agent('claude'))).image).not.toBe(before);
  } finally {
    vi.unstubAllEnvs();
    await rm(copy, { recursive: true, force: true });
  }
});

test('each reviewer kind installs its own pinned client', async () => {
  const versions = { claude: claudeVersion, codex: codexVersion, opencode: opencodeVersion };
  for (const kind of ['claude', 'codex', 'opencode'] as const) {
    const { dockerfile, files } = await providerReviewDefinition(agent(kind));
    expect(dockerfile).toContain(`RUN bash /tmp/malm/install-${kind}.sh`);
    expect(files[`install-${kind}.sh`]).toContain(versions[kind]);
    expect(files[`install-${kind}.sh`]).toContain(`/usr/local/bin/${kind}`);
  }
});

test('an opencode reviewer carries the locked submission tool dependencies', async () => {
  const claude = await providerReviewDefinition(agent('claude'));
  const opencode = await providerReviewDefinition(agent('opencode'));

  expect(claude.dockerfile).not.toContain('opencode-ai@');
  expect(opencode.dockerfile).toContain(`review-install.sh opencode-ai@${opencodeVersion}`);
});
