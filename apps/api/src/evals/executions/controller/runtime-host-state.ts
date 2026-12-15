import { join } from 'node:path';
import {
  allowed,
  assertRuntimeAccess,
  controllerUid,
  fail,
  type AccessNeed,
  type HostNode,
} from './runtime-host-access.ts';

export type HostState = {
  nodes: Map<string, HostNode>;
  handles: Map<number, string>;
  nextFd: number;
};

/** Lookups and permission checks over one host's nodes. */
export const hostOps = (state: HostState) => {
  const lookup = (path: string) => state.nodes.get(path);
  const requireEntry = (path: string) => {
    const entry = lookup(path);
    if (!entry) {
      throw fail('ENOENT', path);
    }
    return entry;
  };
  const check = (path: string, uid: number, need: AccessNeed = {}) =>
    assertRuntimeAccess(lookup, path, { uid, need });
  const requireDirectory = (path: string, uid: number, need: AccessNeed = {}) => {
    const entry = check(path, uid, { ...need, enter: true });
    if (entry.kind !== 'directory') {
      throw fail('ENOTDIR', path);
    }
    return entry;
  };
  const create = (path: string, entry: HostNode) => {
    state.nodes.set(path, entry);
    return entry;
  };
  const names = (path: string) => {
    const prefix = path === '/' ? '/' : path + '/';
    return [...state.nodes.keys()]
      .filter((key) => key.startsWith(prefix) && !key.slice(prefix.length).includes('/'))
      .map((key) => key.slice(prefix.length))
      .sort();
  };
  return { lookup, requireEntry, check, requireDirectory, create, names };
};
export type HostOps = ReturnType<typeof hostOps>;

/**
 * Every read `tar -C source -cf - .` performs, checked as the controller.
 * Staging is a controller read, so a directory handed to uid 2000 fails here
 * exactly as the real transfer would.
 */
export const assertStagingReadable = (ops: HostOps, source: string) => {
  const walk = (path: string) => {
    for (const name of ops.names(path)) {
      const nested = join(path, name);
      const entry = ops.requireEntry(nested);
      if (entry.kind === 'symlink') {
        // `tar` copies a link itself; it never follows one out of the archive.
        continue;
      }
      if (entry.kind === 'directory') {
        ops.requireDirectory(nested, controllerUid, { read: true });
        walk(nested);
        continue;
      }
      if (entry.kind === 'file' && (allowed(entry, controllerUid) & 4) === 0) {
        throw fail('EACCES', nested);
      }
    }
  };
  ops.requireDirectory(source, controllerUid, { read: true });
  walk(source);
};
