import {
  makeNode,
  parentOf,
  runtimeUid,
  type HostNode,
  type HostNodeKind,
} from './runtime-host-access.ts';
import { hostFileSystem } from './runtime-host-fs.ts';
import { assertStagingReadable, hostOps, type HostState } from './runtime-host-state.ts';

/**
 * A no-DAC filesystem for controller tests. The local controller runs as uid 0
 * with gid 2000 and no `CAP_DAC_OVERRIDE`, so a `2000:2000 0700` directory is
 * opaque to it; children run as uid 2000. Every operation checks the same
 * permission bits the kernel would, so a child that cannot enter its directory,
 * or a controller that enters a directory it handed away, fails with `EACCES`.
 */

export { assertRuntimeAccess } from './runtime-host-access.ts';

export type RuntimeHost = {
  nodes: Map<string, HostNode>;
  reset(): void;
  seed(path: string, kind: HostNodeKind, overrides?: Partial<HostNode>): HostNode;
  at(path: string): HostNode | undefined;
  /** Called for a durable `wx` creation, so a test can record fact publication. */
  onCreate?: ((path: string) => void) | undefined;
  child: {
    enter(path: string): void;
    write(path: string, body?: string): void;
    mkdir(path: string, mode?: number): void;
  };
  /**
   * Every read `tar -C source -cf - .` performs, checked as the controller.
   * Staging is a controller read, so a directory handed to uid 2000 fails here
   * exactly as the real transfer would.
   */
  assertStagingReadable(source: string): void;
  fileSystem(): Record<string, unknown>;
};

export const createRuntimeHost = (): RuntimeHost => {
  const state: HostState = { nodes: new Map(), handles: new Map(), nextFd: 3 };
  const ops = hostOps(state);

  const reset = () => {
    state.nodes.clear();
    state.handles.clear();
    state.nodes.set('/', makeNode('directory', { gid: 0, mode: 0o755 }));
  };
  reset();

  const seed = (path: string, kind: HostNodeKind, overrides: Partial<HostNode> = {}) =>
    ops.create(path, makeNode(kind, overrides));

  const child = {
    enter(path: string) {
      ops.requireDirectory(path, runtimeUid);
    },
    write(path: string, body = '') {
      ops.requireDirectory(parentOf(path), runtimeUid, { write: true });
      ops.create(path, makeNode('file', { uid: runtimeUid, body: Buffer.from(body) }));
    },
    mkdir(path: string, mode = 0o700) {
      ops.requireDirectory(parentOf(path), runtimeUid, { write: true });
      ops.create(path, makeNode('directory', { uid: runtimeUid, mode }));
    },
  };

  const runtime: RuntimeHost = {
    nodes: state.nodes,
    reset,
    seed,
    at: ops.lookup,
    child,
    assertStagingReadable: (source) => {
      assertStagingReadable(ops, source);
    },
    fileSystem: () => hostFileSystem(state, ops, (path) => runtime.onCreate?.(path)),
    onCreate: undefined,
  };
  return runtime;
};

/** The fixture used by a test file; Vitest isolates module state per file. */
let shared: RuntimeHost | undefined;
export const runtimeHost = (): RuntimeHost => (shared ??= createRuntimeHost());
export const runtimeHostFileSystem = (): Record<string, unknown> => runtimeHost().fileSystem();
