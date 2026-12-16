import type { Server, Socket } from 'node:net';
import type { Database } from '../../../../database/connection.ts';
import type { ControllerScope, ProviderModelSecret } from '@malm/eval-contracts';
import type { ExecutionControllerConfig } from '../config.schema.ts';
import { sandbox } from '../sandbox/adapter.ts';
import { measureControllerPhase, observeControllerAgent } from '../telemetry.ts';
import type { RuntimeAssignment } from './assignment.ts';
import type { RuntimeMember } from './members.ts';

/** The provider a run drives; its variables stay in this process and never enters a record. */
export type ProviderRuntime = {
  name: string;
  environment: string;
  /** The variables its profile names, by name. */
  credentials: Record<string, string>;
  labels: Record<string, string>;
  modelSecret?: ProviderModelSecret;
  /**
   * The organization's real model key for a sandbox that holds no proxy
   * (Docker). It reaches the trial's credential variable and is redacted from
   * every recorded output; a proxied sandbox keeps its placeholder instead.
   */
  deliveredModelKey?: string;
};

/** The live coordination state one runtime's request handlers, leases and settlement share. */
export type RuntimeSession = {
  config: ExecutionControllerConfig;
  pool: Database;
  scope: ControllerScope;
  members: Map<string, RuntimeMember>;
  assignment: RuntimeAssignment;
  shutdown: AbortSignal;
  cancellation: AbortController;
  abort: () => void;
  fail: (error: unknown) => void;
  controlFailure?: Error;
  provider: ProviderRuntime;
  /** Clears the provider start deadline once a sandbox is granted. */
  providerStarted?: () => void;
  handlers: Set<Promise<unknown>>;
};

/** Start coordination: shutdown cancels the runtime, and the first failure is kept. */
export const openRuntimeSession = (
  context: Pick<
    RuntimeSession,
    'config' | 'pool' | 'scope' | 'members' | 'assignment' | 'shutdown' | 'provider'
  >,
) => {
  const cancellation = new AbortController();
  const abort = () => {
    cancellation.abort();
  };
  const session: RuntimeSession = {
    ...context,
    cancellation,
    abort,
    fail: (error) => {
      session.controlFailure ??=
        error instanceof Error ? error : new Error('Runtime coordination failed.');
      abort();
    },
    handlers: new Set(),
  };
  context.shutdown.addEventListener('abort', abort, { once: true });
  if (context.shutdown.aborted) {
    abort();
  }
  return session;
};

export const stopPlacement = (
  session: RuntimeSession,
  member: RuntimeMember,
  granted: NonNullable<RuntimeMember['granted']>,
) => {
  member.stopping ??= measureControllerPhase(
    'stop',
    () => sandbox.stop(session.config, granted.operation, granted.sandbox),
    member.scope,
  );
  return member.stopping;
};

export const stopMember = (session: RuntimeSession, member: RuntimeMember) => {
  member.cancel.abort();
  session.abort();
  if (member.granted) {
    // Settlement awaits the same stop request and retains the attempt on failure.
    void stopPlacement(session, member, member.granted).catch(() => {});
  }
};

/** The runtime's request socket, when the child does not frame requests over stdio. */
export type RuntimeSocket = { server: Server; sockets: Set<Socket> };

/** Release timers, listeners, sockets and pending work, whether the runtime settled or failed. */
export const closeRuntimeSession = async (
  session: RuntimeSession,
  socket: RuntimeSocket | undefined,
) => {
  const members = [...session.members.values()];
  for (const member of members) {
    observeControllerAgent(member.scope, 'task', false);
  }
  session.abort();
  session.shutdown.removeEventListener('abort', session.abort);
  for (const open of socket?.sockets ?? []) {
    open.destroy();
  }
  await Promise.allSettled([
    ...session.handlers,
    ...members.flatMap((member) => (member.stopping ? [member.stopping] : [])),
  ]);
  if (socket) {
    await new Promise<void>((resolve) => {
      socket.server.close(() => {
        resolve();
      });
    });
  }
};
