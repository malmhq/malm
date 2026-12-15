import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';
import type { EvalAgent } from '@malm/eval-contracts';
import { evaluationRuntimeFile } from '../../../runtime-file.ts';
import { claudeInstallation } from '../../../agents/claude/installation.ts';
import { codexInstallation } from '../../../agents/codex/installation.ts';
import { opencodeInstallation, opencodeVersion } from '../../../agents/opencode/installation.ts';

/** The pinned base. A provider replays only the Dockerfile's other lines, so install.sh owns the runtime. */
const reviewerBase =
  'mirror.gcr.io/library/python:3.12.16-slim-bookworm@sha256:44cf1793efa7c7a476bb0f2cff81443f4a072c90c1cb127e2924933daa3e8c64';

const installations = {
  claude: claudeInstallation,
  codex: codexInstallation,
  opencode: opencodeInstallation,
} as const;

const reviewFiles = [
  'provider/review-install.sh',
  'review-adapter.py',
  'runtime/model-proxy.py',
  'backends/opencode_backend.py',
];

/** The build context the provider's builder needs beside the Dockerfile. */
const contextFiles = async () =>
  Object.fromEntries(
    await Promise.all(
      reviewFiles.map(
        async (file) =>
          [
            basename(file),
            await readFile(evaluationRuntimeFile(`execution/review/${file}`), 'utf8'),
          ] as const,
      ),
    ),
  );

/**
 * An opencode reviewer resolves its submission tool from a preinstalled, locked
 * dependency tree; the agent image's `ARG PACKAGE` step does the same for Docker.
 */
const opencodeTools = () => `RUN mkdir -p /opt/malm/reviewer-tools \\
    && printf '%s\\n' \\
        '{"private":true,' \\
        '"dependencies":{"zod":"4.6.7","@opencode-ai/plugin":"${opencodeVersion}"},' \\
        '"overrides":{"@opencode-ai/plugin":{"zod":"$zod"}}}' \\
        > /opt/malm/reviewer-tools/package.json \\
    && (cd /opt/malm/reviewer-tools && npm install --no-audit --no-fund) \\
    && rm -rf /root/.npm`;

/**
 * The Dockerfile a provider builds the reviewer sandbox from. E2B's builder accepts
 * only one stage, so the reviewer image's pinned layers are composed directly here.
 */
export const providerReviewDefinition = async (agent: EvalAgent) => {
  const { id, install, after, setup } = installations[agent.kind];
  const files = await contextFiles();
  // A single-quoted shell word; the install arguments and after-steps hold no single quote.
  const steps = [
    `FROM ${reviewerBase}`,
    'COPY review-install.sh review-adapter.py model-proxy.py opencode_backend.py /opt/malm/',
    `RUN bash /opt/malm/review-install.sh ${agent.kind} '${install}' '${after}'`,
    setup,
    ...(agent.kind === 'opencode' ? [opencodeTools()] : []),
    'ENV PATH=/opt/malm/venv/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin HOME=/review/home REWARDKIT_LOG_DIR=/review/logs LITELLM_LOCAL_MODEL_COST_MAP=True LANG=C.UTF-8',
    'WORKDIR /review',
    'USER malm',
  ].filter((line) => line.length > 0);
  const dockerfile = steps.join('\n') + '\n';
  // The runtime identity covers everything the sandbox is built from, install script included.
  const hash = createHash('sha256').update(id).update(dockerfile);
  Object.values(files).forEach((content) => hash.update(content));
  return { dockerfile, files, identity: hash.digest('hex') };
};
