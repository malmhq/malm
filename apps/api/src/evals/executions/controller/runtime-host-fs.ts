import { join } from 'node:path';
import {
  allowed,
  bodyAs,
  controllerUid,
  fail,
  infoOf,
  makeNode,
  parentOf,
  runtimeGid,
} from './runtime-host-access.ts';
import { openFor } from './runtime-host-handle.ts';
import type { HostOps, HostState } from './runtime-host-state.ts';

const metadataOps = (ops: HostOps) => ({
  chmod: (path: string, next: number) => {
    ops.check(parentOf(path), controllerUid);
    const entry = ops.requireEntry(path);
    // The controller has CHOWN but not FOWNER, so it cannot chmod a file it
    // does not own even as uid 0.
    if (entry.uid !== controllerUid) {
      return Promise.reject(fail('EPERM', path));
    }
    entry.mode = next;
    return Promise.resolve();
  },
  chown: (path: string, uid: number, gid = uid) => {
    ops.check(parentOf(path), controllerUid);
    const entry = ops.requireEntry(path);
    entry.uid = uid;
    entry.gid = gid;
    return Promise.resolve();
  },
  lchown: (path: string, uid: number, gid = runtimeGid) => {
    ops.check(parentOf(path), controllerUid);
    const entry = ops.requireEntry(path);
    entry.uid = uid;
    entry.gid = gid;
    return Promise.resolve();
  },
  lstat: (path: string) =>
    Promise.resolve().then(() => {
      if (path !== '/') {
        ops.check(parentOf(path), controllerUid);
      }
      return infoOf(ops.requireEntry(path));
    }),
});

/** The directories `mkdir -p path` would have to create, outermost first. */
const missingDirectories = (ops: HostOps, path: string) => {
  const missing: string[] = [];
  for (let current = path; !ops.lookup(current); current = parentOf(current)) {
    missing.unshift(current);
    if (current === '/') {
      break;
    }
  }
  return missing;
};

const directoryOps = (state: HostState, ops: HostOps) => ({
  mkdir: (path: string, options: { recursive?: boolean; mode?: number } = {}) => {
    if (ops.lookup(path)) {
      return options.recursive ? Promise.resolve(undefined) : Promise.reject(fail('EEXIST', path));
    }
    for (const current of missingDirectories(ops, path)) {
      if (ops.lookup(current)) {
        continue;
      }
      ops.check(parentOf(current), controllerUid, { write: true });
      ops.create(current, makeNode('directory', { mode: options.mode ?? 0o777 }));
    }
    return Promise.resolve(undefined);
  },
  readdir: (path: string, options: { withFileTypes?: boolean } = {}) =>
    Promise.resolve().then(() => {
      ops.requireDirectory(path, controllerUid, { read: true });
      const listed = ops.names(path);
      if (!options.withFileTypes) {
        return listed;
      }
      return listed.map((name) => {
        const entry = ops.requireEntry(join(path, name));
        return {
          name,
          isDirectory: () => entry.kind === 'directory',
          isFile: () => entry.kind === 'file',
          isSymbolicLink: () => entry.kind === 'symlink',
        };
      });
    }),
  rename: (from: string, to: string) => {
    ops.check(parentOf(from), controllerUid);
    ops.check(parentOf(to), controllerUid, { write: true });
    ops.requireEntry(from);
    if (ops.lookup(to)) {
      return Promise.reject(fail('EEXIST', to));
    }
    for (const key of [...state.nodes.keys()]) {
      if (key === from || key.startsWith(from + '/')) {
        const moved = state.nodes.get(key);
        if (moved) {
          state.nodes.set(to + key.slice(from.length), moved);
          state.nodes.delete(key);
        }
      }
    }
    return Promise.resolve();
  },
  rm: (path: string, options: { recursive?: boolean } = {}) => {
    ops.check(parentOf(path), controllerUid, { write: true });
    const entry = ops.lookup(path);
    if (!entry) {
      return Promise.resolve();
    }
    if (entry.kind === 'directory' && !options.recursive) {
      return Promise.reject(fail('EISDIR', path));
    }
    for (const key of [...state.nodes.keys()]) {
      if (key === path || key.startsWith(path + '/')) {
        state.nodes.delete(key);
      }
    }
    return Promise.resolve();
  },
});

const fileOps = (state: HostState, ops: HostOps) => ({
  link: (from: string, to: string) => {
    ops.check(parentOf(to), controllerUid, { write: true });
    const source = ops.requireEntry(from);
    if (ops.lookup(to)) {
      return Promise.reject(fail('EEXIST', to));
    }
    // One inode, two names; unlinking either decrements the shared link count.
    source.nlink += 1;
    state.nodes.set(to, source);
    return Promise.resolve();
  },
  readFile: (path: string, options?: string | { encoding?: string }) => {
    ops.check(parentOf(path), controllerUid);
    const entry = ops.requireEntry(path);
    if ((allowed(entry, controllerUid) & 4) === 0) {
      return Promise.reject(fail('EACCES', path));
    }
    return Promise.resolve(bodyAs(entry.body, options));
  },
  unlink: (path: string) => {
    ops.check(parentOf(path), controllerUid, { write: true });
    const entry = ops.requireEntry(path);
    if (entry.kind === 'directory') {
      return Promise.reject(fail('EISDIR', path));
    }
    entry.nlink -= 1;
    state.nodes.delete(path);
    return Promise.resolve();
  },
  writeFile: (path: string, body: string | Buffer, options: { mode?: number } = {}) => {
    ops.check(parentOf(path), controllerUid, { write: true });
    const entry =
      ops.lookup(path) ?? ops.create(path, makeNode('file', { mode: options.mode ?? 0o666 }));
    entry.body = Buffer.from(body);
    return Promise.resolve();
  },
});

/** The `fs/promises` surface the controller uses, over one host's nodes. */
export const hostFileSystem = (
  state: HostState,
  ops: HostOps,
  created: (path: string) => void,
): Record<string, unknown> => ({
  ...metadataOps(ops),
  ...directoryOps(state, ops),
  ...fileOps(state, ops),
  open: openFor(state, ops, created),
});
