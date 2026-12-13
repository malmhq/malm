import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';
import type { EvalAgent } from '@malm/eval-contracts';
import { evaluationRuntimeFile } from '../../../runtime-file.ts';
import { claudeInstallation } from '../../../agents/claude/installation.ts';
import { codexInstallation } from '../../../agents/codex/installation.ts';
import { opencodeInstallation, opencodeVersion } from '../../../agents/opencode/installation.ts';

/**
 * The reviewer image's Python base, kept in step with review.Dockerfile. A provider
 * builds its sandbox from a Dockerfile, so this definition cannot use that image's
 * stages: it starts from the same Python base and adds Node and the reviewer CLI.
 */
const reviewerBase =
  'mirror.gcr.io/library/python:3.12.16-slim-bookworm@sha256:44cf1793efa7c7a476bb0f2cff81443f4a072c90c1cb127e2924933daa3e8c64';

const installations = {
  claude: claudeInstallation,
  codex: codexInstallation,
  opencode: opencodeInstallation,
} as const;

const reviewFiles = ['review-adapter.py', 'runtime/model-proxy.py', 'backends/opencode_backend.py'];

/** The build context the provider's builder needs beside the Dockerfile. */
const contextFiles = async () => {
  const contents = await Promise.all(
    reviewFiles.map((file) => readFile(evaluationRuntimeFile(`execution/review/${file}`), 'utf8')),
  );
  return Object.fromEntries(reviewFiles.map((file, index) => [basename(file), contents[index]]));
};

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

/** One agent's install and its shared CLI layer, without the stages Docker needs. */
const agentSteps = (installation: (typeof installations)[keyof typeof installations]) => {
  const install = installation.stage.replace(/^FROM [^\n]*\n/u, '');
  const layer = installation.layer.replace(/^COPY [^\n]*\n/u, '');
  return [install, layer, installation.setup].filter((line) => line.length > 0);
};

/**
 * The Dockerfile a provider builds the reviewer sandbox from. E2B's builder accepts
 * only one stage, so the reviewer image's pinned layers are composed directly here.
 */
export const providerReviewDefinition = async (agent: EvalAgent) => {
  const installation = installations[agent.kind];
  const steps = [
    `FROM ${reviewerBase}`,
    'ENV DEBIAN_FRONTEND=noninteractive',
    `RUN apt-get update \\
    && apt-get install -y --no-install-recommends ca-certificates curl git ripgrep gnupg \\
    && curl -fsSL https://deb.nodesource.com/setup_22.x | bash - \\
    && apt-get install -y --no-install-recommends nodejs \\
    && rm -rf /var/lib/apt/lists/*`,
    // E2B's base image already owns uid and gid 1000 (its `user`), so malm takes the next free ids.
    'RUN useradd --create-home --shell /bin/bash malm',
    'RUN pip install --no-cache-dir harbor-rewardkit==0.2.3',
    'COPY review-adapter.py model-proxy.py opencode_backend.py /opt/malm/',
    // The build context's files arrive private to root; the reviewer runs as malm.
    'RUN chmod -R a+rX /opt/malm',
    ...agentSteps(installation),
    ...(agent.kind === 'opencode' ? [opencodeTools()] : []),
    'ENV HOME=/review/home REWARDKIT_LOG_DIR=/review/logs LITELLM_LOCAL_MODEL_COST_MAP=True LANG=C.UTF-8',
    'RUN mkdir -p /review/home /review/logs /workspace && chown -R malm:malm /review /workspace',
    'WORKDIR /review',
    'USER malm',
  ];
  return { dockerfile: steps.join('\n') + '\n', files: await contextFiles() };
};
