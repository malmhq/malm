import { expect, test } from 'vitest';
import { createTaskEnforcement, taskPidLimit } from '@malm/eval-contracts';
import { evalMcpForwarderComposeSchema } from './forwarder-compose.schema.ts';

test('a bounded trial sandbox accepts the admitted process limit', () => {
  const { main } = createTaskEnforcement({
    concurrency: 1,
    cpu_millis: 1000,
    memory_mib: 1792,
    disk_mib: 1024,
    pids: taskPidLimit(1),
    timeout_seconds: 0,
  });
  const compose = {
    services: {
      main: {
        labels: { 'com.malm.evaluation-run': 'run' },
        cpus: main.cpu_millis / 1000,
        mem_limit: main.memory_mib * 1024 ** 2,
        memswap_limit: main.memory_mib * 1024 ** 2,
        pids_limit: main.pids,
        restart: 'no',
        user: '1000:1000',
        privileged: false,
        read_only: false,
        cap_drop: ['ALL'],
        cap_add: ['CHOWN', 'DAC_OVERRIDE'],
        security_opt: ['no-new-privileges:true'],
        pid: '',
        ipc: 'private',
        cgroup: 'private',
        entrypoint: [],
        logging: { driver: 'json-file', options: { 'max-size': '1m', 'max-file': '2' } },
      },
    },
  };
  expect(evalMcpForwarderComposeSchema.parse(compose)).toStrictEqual(compose);
});
