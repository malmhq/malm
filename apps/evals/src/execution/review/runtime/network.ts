import { execFile } from 'node:child_process';
import { v4 as randomUUID } from 'uuid';
import { promisify } from 'node:util';
import type { ReviewRuntime } from '../review-runtime.schema.ts';
import type { z } from 'zod';
import { forwardedReviewModelSchema } from '../forwarding/model.schema.ts';
import type { EvalAgent } from '@malm/eval-contracts';
import { reviewTimeouts } from '../limits.ts';
import { EvaluationError } from '../../errors.ts';
import { reviewFailures } from '../errors.ts';

const execute = promisify(execFile);

export class ReviewCleanupError extends Error {}

/** The only hosts a reviewer's egress proxy lets through. */
const reviewModelHosts = (reviewer: EvalAgent) => {
  const provider = reviewer.kind === 'opencode' ? reviewer.model.split('/')[0] : reviewer.kind;
  if (provider === 'deepseek') {
    return ['api.deepseek.com'];
  }
  if (provider === 'opencode-go') {
    return ['opencode.ai'];
  }
  // Codex on a ChatGPT plan talks to the ChatGPT backend, not the API.
  if (reviewer.auth.kind === 'chatgpt-plan') {
    return ['chatgpt.com'];
  }
  return provider === 'codex' || provider === 'openai' ? ['api.openai.com'] : ['api.anthropic.com'];
};

/** An internal reviewer network reaches the internet only through a model-host allowlist proxy. */
export const openReviewNetwork = async (
  runtime: ReviewRuntime,
  reviewer: EvalAgent,
  {
    forwarded,
    executionId,
  }: {
    forwarded?: z.infer<typeof forwardedReviewModelSchema> | undefined;
    executionId?: string | undefined;
  } = {},
) => {
  if (forwarded) {
    forwardedReviewModelSchema.parse(forwarded);
    return { network: 'bridge', close: () => Promise.resolve() };
  }
  const suffix = randomUUID();
  const network = `malm-review-${suffix}`;
  const proxy = `malm-review-proxy-${suffix}`;
  const hosts = reviewModelHosts(reviewer);
  // The label lets `malm server down` find what a killed run left behind.
  const label = executionId ? ['--label', `com.malm.evaluation-run=${executionId}`] : [];
  let networkCreated = false;
  let proxyCreated = false;
  const close = async (preserveNetwork = false) => {
    const options = { timeout: reviewTimeouts.cleanup * 1000 };
    const removedProxy =
      !proxyCreated ||
      (await execute('docker', ['rm', '--force', proxy], options).then(
        () => true,
        () => false,
      ));
    const removedNetwork =
      !networkCreated ||
      preserveNetwork ||
      (await execute('docker', ['network', 'rm', network], options).then(
        () => true,
        () => false,
      ));
    if (!removedProxy || !removedNetwork) {
      throw new ReviewCleanupError(
        `Review cleanup could not remove proxy ${proxy} or network ${network}. Verify stopped containers and remove the retained resources before retrying.`,
      );
    }
  };
  try {
    await execute('docker', ['network', 'create', '--internal', ...label, network]);
    networkCreated = true;
    await execute('docker', [
      'create',
      '--name',
      proxy,
      ...label,
      '--network',
      network,
      '--network-alias',
      'model-egress',
      '--read-only',
      '--cap-drop',
      'ALL',
      '--security-opt',
      'no-new-privileges',
      '--memory',
      '256m',
      '--pids-limit',
      '128',
      '--env',
      `MALM_MODEL_HOSTS=${JSON.stringify(hosts)}`,
      runtime.image_id,
      'python',
      '/opt/malm/model-proxy.py',
    ]);
    proxyCreated = true;
    await execute('docker', ['network', 'connect', 'bridge', proxy]);
    await execute('docker', ['start', proxy]);
    return { network, close };
  } catch {
    await close();
    throw new EvaluationError(reviewFailures.reviewNetworkUnavailable);
  }
};
