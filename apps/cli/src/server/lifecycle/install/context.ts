import type { z } from 'zod';
import type { HostPlatform } from '../../platform.ts';
import type { runProcess } from '../../process.ts';
import type { K3dServerState, serverUpOptionsSchema } from '../../server.schema.ts';
import type { enginePlatformImages } from '../../server-images.ts';
import type { ServerAdminIdentity } from '../admin.ts';
import type { ServerPhase, ToolTarget } from '../names.ts';

export type InstallDependencies = {
  run?: typeof runProcess;
  portInUse?: (port: number) => Promise<boolean>;
  cwd?: string;
  progress?: (phase: ServerPhase) => void;
  /** Human stderr lines inside a phase, such as per-image build progress. */
  log?: (message: string) => void;
  /** Transient text for the running phase, such as the image being pulled; dropped when absent. */
  step?: (text: string) => void;
  /** Reuse an already imported image instead of building one (server reset). */
  imageTag?: string;
  /** The installed CLI package root, where a release bundles `server-images.json`. */
  packageRoot?: string;
  platform?: HostPlatform;
  /** Pause between image import attempts; tests set it to 0. */
  importRetryDelayMs?: number;
  /** Test-only override for the node health wait. */
  sleep?: (ms: number) => Promise<unknown>;
  /** Starts the detached runtime image download; tests replace it. */
  startRuntimeDownload?: () => Promise<void>;
};

/** What the preflight decided, before any cluster work. */
export type InstallContext = {
  run: typeof runProcess;
  dependencies: InstallDependencies;
  progress: (phase: ServerPhase) => void;
  log: (message: string) => void;
  step: (text: string) => void;
  options: z.infer<typeof serverUpOptionsSchema>;
  admin: ServerAdminIdentity;
  source: string;
  existing: K3dServerState | undefined;
  port: number;
  socket: string;
  target: ToolTarget;
  clusterExists: boolean;
  registryExists: boolean;
  released: Awaited<ReturnType<typeof enginePlatformImages>> | undefined;
};
