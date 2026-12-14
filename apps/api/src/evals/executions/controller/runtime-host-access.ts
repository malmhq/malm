import { join } from 'node:path';

export const controllerUid = 0;
export const runtimeUid = 2000;
export const runtimeGid = 2000;

export type HostNodeKind = 'directory' | 'file' | 'symlink' | 'fifo' | 'socket';
export type HostNode = {
  kind: HostNodeKind;
  uid: number;
  gid: number;
  mode: number;
  nlink: number;
  body: Buffer;
};

export const fail = (code: string, path: string) =>
  Object.assign(new Error(`${code}: ${path}`), { code, path });
export const parentOf = (path: string) => path.slice(0, path.lastIndexOf('/')) || '/';
export const makeNode = (kind: HostNodeKind, overrides: Partial<HostNode> = {}): HostNode => ({
  kind,
  uid: controllerUid,
  gid: runtimeGid,
  mode: kind === 'directory' ? 0o700 : 0o600,
  nlink: 1,
  body: Buffer.alloc(0),
  ...overrides,
});

/** Permission bits for `uid` against `entry`, using the controller's gid 2000. */
export const allowed = (entry: HostNode, uid: number) => {
  if (entry.uid === uid) {
    return (entry.mode >> 6) & 7;
  }
  if (entry.gid === runtimeGid) {
    return (entry.mode >> 3) & 7;
  }
  return entry.mode & 7;
};

export const infoOf = (entry: HostNode) => ({
  uid: entry.uid,
  gid: entry.gid,
  mode: entry.mode,
  nlink: entry.nlink,
  size: entry.body.length,
  isFile: () => entry.kind === 'file',
  isDirectory: () => entry.kind === 'directory',
  isSymbolicLink: () => entry.kind === 'symlink',
});

/** A file body as `fs` returns it: decoded when an encoding is asked for. */
export const bodyAs = (body: Buffer, options?: string | { encoding?: string }) => {
  const encoding = typeof options === 'string' ? options : options?.encoding;
  const copy = Buffer.from(body);
  return encoding ? new TextDecoder(encoding).decode(copy) : copy;
};

export type AccessNeed = { read?: boolean; write?: boolean; enter?: boolean };
export type AccessLookup = (path: string) => HostNode | undefined;

const needBits = [
  ['enter', 1],
  ['read', 4],
  ['write', 2],
] as const;

const existing = (lookup: AccessLookup, path: string) => {
  const entry = lookup(path);
  if (!entry) {
    throw fail('ENOENT', path);
  }
  return entry;
};

/**
 * Walk `path` as `uid`. Every parent must grant traverse, and the final entry
 * must grant `read`, `write` and `enter` when asked. Used by both the in-memory
 * fixture and real-filesystem tests that overlay controller ownership.
 */
export const assertRuntimeAccess = (
  lookup: AccessLookup,
  path: string,
  who: { uid: number; need?: AccessNeed },
) => {
  const { uid, need = {} } = who;
  let current = '/';
  for (const part of path.split('/').filter(Boolean)) {
    const entry = existing(lookup, current);
    if (entry.kind !== 'directory') {
      throw fail('ENOTDIR', current);
    }
    if ((allowed(entry, uid) & 1) === 0) {
      throw fail('EACCES', current);
    }
    current = join(current, part);
  }
  const entry = existing(lookup, current);
  for (const [name, bit] of needBits) {
    if (need[name] && (allowed(entry, uid) & bit) === 0) {
      throw fail('EACCES', current);
    }
  }
  return entry;
};
