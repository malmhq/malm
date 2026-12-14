import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, test } from 'vitest';

import { claudeInstallation } from '../../agents/claude/installation.ts';
import { codexInstallation } from '../../agents/codex/installation.ts';
import { opencodeInstallation } from '../../agents/opencode/installation.ts';
import { sandboxDockerfile } from './build-image.ts';

const source = fileURLToPath(new URL('.', import.meta.url));
const recipe = async (name: string) => readFile(join(source, name), 'utf8');

describe('the provider sandbox definition', () => {
  test('is one stage, so a provider that refuses multi-stage Dockerfiles can build it', async () => {
    const dockerfile = sandboxDockerfile(
      await recipe('runtime-base.Dockerfile'),
      await recipe('agents.Dockerfile'),
    );
    const fromLines = dockerfile.split('\n').filter((line) => line.startsWith('FROM '));
    expect(fromLines).toHaveLength(1);
    expect(fromLines[0]).toContain('node:22');
    // A stage copy would need the stages this recipe leaves out.
    expect(dockerfile).not.toContain('COPY --from=');
  });

  test('installs the same agent versions the runtime image records', async () => {
    const dockerfile = sandboxDockerfile(
      await recipe('runtime-base.Dockerfile'),
      await recipe('agents.Dockerfile'),
    );
    for (const { stage } of [claudeInstallation, codexInstallation, opencodeInstallation]) {
      // The stage's own install command, carried over unchanged.
      const install = stage.split('\n')[1];
      expect(install, stage).toBeDefined();
      expect(dockerfile).toContain(install);
    }
    expect(dockerfile).toContain('COPY mcp-readiness-check/ /opt/malm/mcp-readiness-check/');
    expect(dockerfile).toContain('COPY cli-recorder.mjs /opt/malm-cli-recorder.mjs');
  });

  test('runs as the image user the trials use, not root', async () => {
    const dockerfile = sandboxDockerfile(
      await recipe('runtime-base.Dockerfile'),
      await recipe('agents.Dockerfile'),
    );
    expect(dockerfile.trimEnd().endsWith('USER malm\nWORKDIR /workspace')).toBe(true);
  });

  test('refuses a recipe whose base stage it cannot find', () => {
    expect(() => sandboxDockerfile('FROM scratch\n', 'FROM runtime-base\n')).toThrow(
      'runtime-base stage',
    );
    expect(() => sandboxDockerfile('FROM node:22 AS runtime-base\n', 'FROM scratch\n')).toThrow(
      'does not start from runtime-base',
    );
  });
});
