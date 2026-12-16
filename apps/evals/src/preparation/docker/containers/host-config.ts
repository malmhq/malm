import type { PreparationOptions } from '../../prepare.schema.ts';
import { preparationSliceName, preparationContainerMemory } from '../scope.ts';
import { containerHostSchema } from './containers.schema.ts';

export const containerHostConfig = (
  preparation: PreparationOptions,
  network: string,
  binds: string[],
) => {
  const memory = preparationContainerMemory(preparation.resources.memory_mib);
  return containerHostSchema.parse({
    AutoRemove: false,
    Privileged: false,
    RestartPolicy: { Name: 'no', MaximumRetryCount: 0 },
    NetworkMode: network,
    Memory: memory,
    MemorySwap: memory,
    NanoCpus: preparation.resources.cpu_millis * 1000000,
    PidsLimit: preparation.resources.pids,
    CapDrop: ['ALL'],
    CapAdd: [],
    SecurityOpt: ['no-new-privileges:true'],
    CgroupParent: preparationSliceName(preparation.owner),
    CgroupnsMode: 'private',
    ReadonlyRootfs: true,
    Tmpfs: {
      '/tmp': 'rw,nosuid,nodev,size=67108864,nr_inodes=4096,mode=1777',
      '/home/malm': 'rw,nosuid,nodev,size=67108864,nr_inodes=4096,mode=0700,uid=1000,gid=1000',
      '/workspace': 'rw,nosuid,nodev,size=67108864,nr_inodes=4096,mode=0700,uid=1000,gid=1000',
      '/logs/agent': 'rw,nosuid,nodev,size=67108864,nr_inodes=4096,mode=0700,uid=1000,gid=1000',
    },
    PidMode: '',
    IpcMode: 'private',
    UTSMode: '',
    UsernsMode: '',
    Binds: binds,
    PublishAllPorts: false,
    Devices: [],
    DeviceRequests: [],
    LogConfig: { Type: 'json-file', Config: { 'max-size': '1m', 'max-file': '1' } },
  });
};
