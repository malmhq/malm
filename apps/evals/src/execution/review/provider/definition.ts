import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';
import type { EvalAgent } from '@malm/eval-contracts';
import { evaluationRuntimeFile } from '../../../runtime-file.ts';
import { installLines } from '../../../preparation/runtime/build-image.ts';
import { claudeInstallation } from '../../../agents/claude/installation.ts';
import { codexInstallation } from '../../../agents/codex/installation.ts';
import { opencodeInstallation, opencodeVersion } from '../../../agents/opencode/installation.ts';

/** The pinned base; a provider replays the other instructions and ignores this line. */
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
const contextFiles = async (installation: (typeof installations)[keyof typeof installations]) => {
  const contents = await Promise.all(
    reviewFiles.map((file) => readFile(evaluationRuntimeFile(`execution/review/${file}`), 'utf8')),
  );
  return {
    ...Object.fromEntries(reviewFiles.map((file, index) => [basename(file), contents[index]])),
    [`install-${installation.kind}.sh`]: installation.script,
  };
};

/**
 * The Dockerfile a provider builds the reviewer sandbox from. E2B's builder accepts
 * only one stage, so the reviewer image's pinned layers are composed directly here.
 */
export const providerReviewDefinition = async (agent: EvalAgent) => {
  const installation = installations[agent.harness];
  const package_ = agent.harness === 'opencode' ? ` opencode-ai@${opencodeVersion}` : '';
  const steps = [
    `FROM ${reviewerBase}`,
    'COPY review-install.sh review-adapter.py model-proxy.py opencode_backend.py /opt/malm/',
    `RUN bash /opt/malm/review-install.sh${package_}`,
    installLines(installation),
    // The build context's files arrive private to root; the reviewer runs as malm.
    'RUN chmod -R a+rX /opt/malm',
    'ENV HOME=/review/home REWARDKIT_LOG_DIR=/review/logs LITELLM_LOCAL_MODEL_COST_MAP=True LANG=C.UTF-8',
    'WORKDIR /review',
    'USER malm',
  ];
  return { dockerfile: steps.join('\n') + '\n', files: await contextFiles(installation) };
};
