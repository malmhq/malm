import { serverContainerLabels } from '@malm/contracts';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { evalMcpForwarderComposeSchema } from '../proxies/forwarder-compose.schema.ts';
import type { SecurityProfile, TaskEnforcement, WriteJobInput } from './job-config.types.ts';

/** The compose service a direct docker trial runs, bounded by its profile when it has one. */
const trialCompose = (
  input: WriteJobInput,
  {
    profile,
    securityProfile,
    environment,
  }: {
    profile: TaskEnforcement | undefined;
    securityProfile: SecurityProfile;
    environment: Record<string, string>;
  },
) =>
  evalMcpForwarderComposeSchema.parse({
    services: {
      main: {
        image: input.candidate.runtime.image_id,
        labels: {
          'com.malm.evaluation-run': input.executionId,
          ...serverContainerLabels(process.env),
        },
        ...(profile
          ? {
              cpus: profile.main.cpu_millis / 1000,
              mem_limit: profile.main.memory_mib * 1024 ** 2,
              memswap_limit: profile.main.memory_mib * 1024 ** 2,
              pids_limit: profile.main.pids,
              restart: 'no',
              user: '1000:1000',
              privileged: false,
              // The candidate install runs as root inside this container before the
              // agent starts, so the filesystem stays writable for that one step;
              // the agent and task processes still run as 1000 with no new privileges.
              read_only: false,
              cap_drop: ['ALL'],
              // Harbor's trusted root uploads/chown and the root install need these;
              // task processes have no effective caps.
              cap_add: ['CHOWN', 'DAC_OVERRIDE'],
              security_opt: [
                'no-new-privileges:true',
                ...(securityProfile === 'apparmor-v1' ? ['apparmor=malm-trial-v1'] : []),
              ],
              pid: '',
              ipc: 'private',
              cgroup: 'private',
              entrypoint: [],
              logging: { driver: 'json-file', options: { 'max-size': '1m', 'max-file': '2' } },
            }
          : {}),
        ...(Object.keys(environment).length ? { environment } : {}),
      },
    },
  });

/** A direct docker trial's compose file lives beside its task */
export const writeComposeFiles = async (
  input: WriteJobInput,
  shape: {
    profile: TaskEnforcement | undefined;
    securityProfile: SecurityProfile;
    environment: Record<string, string>;
  },
) => {
  for (const task of input.taskDirectories) {
    const compose = trialCompose(input, shape);
    await mkdir(join(task, 'environment'), { recursive: true, mode: 0o700 });
    await writeFile(
      join(task, 'environment', 'docker-compose.yaml'),
      `${JSON.stringify(compose, null, 2)}\n`,
      {
        mode: 0o600,
      },
    );
  }
};
