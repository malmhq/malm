import { serverContainerLabels } from '@malm/contracts';
import { basename, join } from 'node:path';
import type { acquireReviewCredentials } from './credentials.ts';
import type { parseForwardedReviewer } from './forwarding/environment.ts';
import type { ReviewExecutionInput } from './review-runtime.schema.ts';

type Forwarded = ReturnType<typeof parseForwardedReviewer>;
type Credentials = ReturnType<typeof acquireReviewCredentials>;

export const hardeningArguments = (container: string, network: string) => [
  'create',
  '--name',
  container,
  '--network',
  network,
  '--log-driver',
  'local',
  '--log-opt',
  'max-size=1m',
  '--log-opt',
  'max-file=2',
  '--read-only',
  '--cap-drop',
  'ALL',
  '--security-opt',
  'no-new-privileges',
  '--pids-limit',
  '256',
  '--memory',
  '2g',
  '--memory-swap',
  '2g',
  '--cpus',
  '2',
  '--user',
  `${String(process.getuid?.() ?? 1000)}:${String(process.getgid?.() ?? 1000)}`,
  '--tmpfs',
  '/tmp:rw,nosuid,nodev,size=512m',
];

/**
 * Labels that let `malm server down` and a restarted controller find what a killed review left behind.
 * The controller stops a trial by its Compose project, so a review names its own after its scratch.
 */
export const labelArguments = (executionId: string | undefined, scratch: string) => [
  '--label',
  `com.docker.compose.project=${basename(scratch)}`,
  ...(executionId ? ['--label', `com.malm.evaluation-run=${executionId}`] : []),
  ...Object.entries(serverContainerLabels(process.env)).flatMap(([name, value]) => [
    '--label',
    `${name}=${value}`,
  ]),
];

export const mountArguments = (input: ReviewExecutionInput, scratch: string) => [
  '--mount',
  `type=bind,src=${input.snapshot},dst=/evidence,readonly`,
  '--mount',
  `type=bind,src=${join(scratch, 'request')},dst=/request,readonly`,
  '--mount',
  `type=bind,src=${join(scratch, 'review')},dst=/review`,
  // A plan reviewer reads the login file beside the evidence; no API key env is set.
  ...(input.planLogin
    ? ['--mount', `type=bind,src=${input.planLogin},dst=/run/malm-plan/login,readonly`]
    : []),
  ...labelArguments(input.executionId, scratch),
];

export const environmentArguments = (
  input: ReviewExecutionInput,
  options: { credentials: Credentials; forwarded: Forwarded },
) => [
  ...Object.keys(options.credentials.environment).flatMap((name) => ['--env', name]),
  ...(input.planLogin ? ['--env', 'MALM_PLAN_LOGIN=/run/malm-plan/login'] : []),
  ...['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'http_proxy', 'https_proxy', 'all_proxy'].flatMap(
    (name) => ['--env', `${name}=${options.forwarded ? '' : 'http://model-egress:3128'}`],
  ),
  '--env',
  'NO_PROXY=',
  '--env',
  'no_proxy=',
  input.runtime.image_id,
  'python',
  '/opt/malm/review-adapter.py',
];
