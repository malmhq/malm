import { cp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { required } from '../failures.ts';
import { apiImageRepository, helmImage } from '../images.ts';
import { secretKeysSecretName } from '../secret-keys.ts';
import type { runProcess } from '../process.ts';
import { serverDirectory, serverKubeconfigPath } from '../state.ts';
import {
  apiNodePort,
  kubeconfigMount,
  network,
  serverContext,
  serverNamespace,
  serverOrigin,
  serverRelease,
} from './names.ts';

const chartValues = (options: { port: number; tag: string }): string[] => [
  '--set',
  `image.repository=${apiImageRepository}`,
  '--set',
  `image.tag=${options.tag}`,
  '--set',
  'postgresql.image.repository=mirror.gcr.io/library/postgres',
  '--set',
  'api.service.type=NodePort',
  '--set',
  `api.service.nodePort=${String(apiNodePort)}`,
  '--set',
  `api.publicOrigin=${serverOrigin(options.port)}`,
  // RFC 8252 loopback redirect: the browser that finishes an OAuth Secret
  // is on this machine, and the API accepts http here only on the local server.
  '--set',
  `api.secretOauthRedirectUri=${serverOrigin(options.port)}/v1/secrets/oauth/callback`,
  // The key Secret `prepareSecretKeys` keeps, so writes are enabled. The
  // chart mounts its file; key material never enters Helm values.
  '--set',
  `secretKeys.existingSecret=${secretKeysSecretName}`,
  // Every local server sets this, with or without a plan: it allows a Claude plan token
  // in a Secret and the loopback OAuth redirect above. Malm Cloud never does.
  '--set',
  'api.localPlanSecrets=true',
];

export const installChart = async (
  run: typeof runProcess,
  options: {
    source: string;
    port: number;
    tag: string;
    /** `upgrade` is the second phase, after the first install. */
    phase?: 'replace' | 'upgrade';
    controllerValues?: string[];
  },
): Promise<void> => {
  const values = [...chartValues(options), ...(options.controllerValues ?? [])];
  // The VM behind Docker shares only $HOME, so a package or --source chart is staged under the state directory.
  const chart = join(serverDirectory(), 'chart');
  await rm(chart, { recursive: true, force: true });
  await cp(join(options.source, 'charts/malm'), chart, { recursive: true });
  const command =
    options.phase === 'replace'
      ? ['install', '--replace']
      : options.phase === 'upgrade'
        ? ['upgrade']
        : ['upgrade', '--install'];
  required(
    await run([
      'docker',
      'run',
      '--rm',
      '--network',
      network,
      '--volume',
      `${serverKubeconfigPath()}:${kubeconfigMount}:ro`,
      '--volume',
      `${chart}:/chart:ro`,
      helmImage,
      ...command,
      serverRelease,
      '/chart',
      '--namespace',
      serverNamespace,
      ...(options.phase === 'upgrade' ? [] : ['--create-namespace']),
      '--kubeconfig',
      kubeconfigMount,
      '--kube-context',
      serverContext,
      ...values,
      '--wait',
      '--wait-for-jobs',
      '--timeout',
      '10m',
    ]),
    'INSTALL_FAILED',
    'Installing the Malm chart failed.',
    'See the reported stderr lines, fix the reported resource, then run malm server up again. The cluster was left running.',
  );
};
