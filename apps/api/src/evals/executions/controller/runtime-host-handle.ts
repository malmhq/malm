import { constants } from 'node:fs';
import { join } from 'node:path';
import {
  allowed,
  bodyAs,
  controllerUid,
  fail,
  infoOf,
  makeNode,
  parentOf,
} from './runtime-host-access.ts';
import type { HostOps, HostState } from './runtime-host-state.ts';
import { InvariantError } from '@malm/contracts';

type ReadArgs = [buffer: Buffer, offset: number, length: number, position: number];

const handleFor = (state: HostState, ops: HostOps, path: string) => {
  const fd = state.nextFd++;
  const handle = {
    fd,
    writeFile: async (body: string | Buffer | AsyncIterable<Buffer | string>) => {
      if (typeof body === 'string' || Buffer.isBuffer(body)) {
        ops.requireEntry(path).body = Buffer.from(body);
        return;
      }
      const chunks: Buffer[] = [];
      for await (const chunk of body) {
        chunks.push(Buffer.from(chunk));
      }
      ops.requireEntry(path).body = Buffer.concat(chunks);
    },
    chown: (uid: number, gid: number) => {
      const entry = ops.requireEntry(path);
      entry.uid = uid;
      entry.gid = gid;
      return Promise.resolve();
    },
    sync: () => Promise.resolve(),
    close: () => {
      state.handles.delete(fd);
      return Promise.resolve();
    },
    stat: () => Promise.resolve(infoOf(ops.requireEntry(path))),
    readFile: (options?: string | { encoding?: string }) =>
      Promise.resolve(bodyAs(ops.requireEntry(path).body, options)),
    // Mirrors `FileHandle.read(buffer, offset, length, position)`.
    read: (...[buffer, offset, length, position]: ReadArgs) => {
      const body = ops.requireEntry(path).body;
      const end = Math.min(body.length, position + length);
      const bytesRead = Math.max(0, end - position);
      body.copy(buffer, offset, position, end);
      return Promise.resolve({ bytesRead, buffer });
    },
    createReadStream: () => {
      throw new InvariantError('The runtime host fixture does not stream file bodies.');
    },
  };
  state.handles.set(fd, path);
  return handle;
};

const creates = (flags: string | number) => {
  if (typeof flags === 'string') {
    return flags.includes('w') || flags.includes('a') || flags.includes('+');
  }
  return (flags & (constants.O_CREAT | constants.O_WRONLY | constants.O_RDWR)) !== 0;
};

/** `openCaptureFile` walks descriptor-relative paths on Linux hosts. */
const resolvePath = (state: HostState, path: string) => {
  if (!path.startsWith('/proc/self/fd/')) {
    return path;
  }
  const [, , , fd, ...rest] = path.split('/');
  const base = state.handles.get(Number(fd));
  if (!base) {
    throw fail('ENOENT', path);
  }
  return join(base, ...rest);
};

/** `open` as the fixture's file system exposes it; `created` sees durable `wx` creations. */
export const openFor = (state: HostState, ops: HostOps, created: (path: string) => void) => {
  const openForWrite = (path: string, flags: string | number, mode: number | undefined) => {
    const exclusive =
      flags === 'wx' || (typeof flags === 'number' && (flags & constants.O_EXCL) !== 0);
    const existing = ops.lookup(path);
    ops.check(parentOf(path), controllerUid, { write: true });
    if (existing && exclusive) {
      return Promise.reject(fail('EEXIST', path));
    }
    if (!existing) {
      ops.create(path, makeNode('file', { mode: mode ?? 0o666 }));
      if (flags === 'wx') {
        created(path);
      }
    }
    return Promise.resolve(handleFor(state, ops, path));
  };
  const openForRead = (path: string) => {
    if (ops.lookup(path)?.kind === 'symlink') {
      return Promise.reject(fail('ELOOP', path));
    }
    ops.check(parentOf(path), controllerUid);
    const entry = ops.requireEntry(path);
    if ((allowed(entry, controllerUid) & 4) === 0) {
      return Promise.reject(fail('EACCES', path));
    }
    return Promise.resolve(handleFor(state, ops, path));
  };
  return (raw: string, flags: string | number, mode?: number) => {
    const path = resolvePath(state, raw);
    if (typeof flags === 'number' && (flags & constants.O_DIRECTORY) !== 0) {
      ops.requireDirectory(path, controllerUid, { read: true });
      return Promise.resolve(handleFor(state, ops, path));
    }
    return creates(flags) ? openForWrite(path, flags, mode) : openForRead(path);
  };
};
