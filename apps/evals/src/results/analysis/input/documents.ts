import { createHash } from 'node:crypto';
import { lstat, open, readdir, type FileHandle } from 'node:fs/promises';
import { basename, join, relative, resolve } from 'node:path';
import { TextDecoder } from 'node:util';
import type { TrialRecord } from '@malm/eval-contracts';
import { resolveEvidencePath } from '../../../evidence/utils/read-evidence-file.ts';
import { credentialFile } from '../../../evidence/review/package-evidence.ts';
import { analysisHash } from '../settings.ts';
import type { AnalysisDocument } from './documents.schema.ts';
import { errorCode } from '@malm/os-compat';

type Reason = NonNullable<AnalysisDocument['reason']>;

interface Walk {
  root: string;
  files: AnalysisDocument[];
  bytes: number;
  exhausted: boolean;
  contents: boolean;
}

type Body = { failure: Reason } | { readBytes: number; sha256: string; text: string };

const unavailable = (path: string, reason: Reason): AnalysisDocument => ({
  path,
  status: 'unavailable',
  sha256: null,
  bytes: null,
  text: null,
  reason,
});

const overLimit = (total: number, size: number) =>
  size > 64 * 1024 * 1024 || total + size > 128 * 1024 * 1024;

/** Null means the bytes are not UTF-8 text. */
const decodePart = (decoder: TextDecoder, part: Uint8Array) => {
  if (part.includes(0)) {
    return null;
  }
  try {
    return decoder.decode(part, { stream: true });
  } catch {
    return null;
  }
};

const decodeTail = (decoder: TextDecoder) => {
  try {
    return decoder.decode();
  } catch {
    return null;
  }
};

const readBody = async (file: FileHandle, walk: Walk): Promise<Body> => {
  const hash = createHash('sha256');
  const buffer = Buffer.alloc(64 * 1024);
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const chunks: string[] = [];
  let readBytes = 0;
  for (;;) {
    const { bytesRead } = await file.read(buffer, 0, buffer.length, null);
    if (!bytesRead) {
      break;
    }
    readBytes += bytesRead;
    if (overLimit(walk.bytes, readBytes)) {
      walk.exhausted = true;
      return { failure: 'size_limit' };
    }
    const part = buffer.subarray(0, bytesRead);
    const text = decodePart(decoder, part);
    if (text === null) {
      return { failure: 'binary' };
    }
    hash.update(part);
    if (walk.contents) {
      chunks.push(text);
    }
  }
  const tail = decodeTail(decoder);
  if (tail === null) {
    return { failure: 'binary' };
  }
  return { readBytes, sha256: hash.digest('hex'), text: chunks.join('') + tail };
};

const readDocument = async (
  walk: Walk,
  target: string,
  { path, size }: { path: string; size: number },
): Promise<AnalysisDocument> => {
  const file = await open(target, 'r');
  try {
    const body = await readBody(file, walk);
    if ('failure' in body) {
      return unavailable(path, body.failure);
    }
    if (body.readBytes !== size) {
      return unavailable(path, 'unreadable');
    }
    walk.bytes += body.readBytes;
    return {
      path,
      status: 'available',
      sha256: body.sha256,
      bytes: body.readBytes,
      text: walk.contents ? body.text : null,
      reason: null,
    };
  } finally {
    await file.close();
  }
};

const visitDirectory = async (walk: Walk, target: string, path: string) => {
  for (const name of (await readdir(target)).sort()) {
    if (!(await visit(walk, join(path, name)))) {
      break;
    }
  }
};

const visitEntry = async (walk: Walk, path: string) => {
  const target = await resolveEvidencePath(walk.root, path);
  const metadata = await lstat(join(walk.root, path));
  if (metadata.isSymbolicLink() || target !== resolve(walk.root, path)) {
    walk.files.push(unavailable(path, 'symlink'));
  } else if (credentialFile.test(basename(path))) {
    walk.files.push(unavailable(path, 'credential'));
  } else if (metadata.isDirectory()) {
    await visitDirectory(walk, target, path);
  } else if (!metadata.isFile()) {
    walk.files.push(unavailable(path, 'unreadable'));
  } else if (overLimit(walk.bytes, metadata.size)) {
    walk.files.push(unavailable(path, 'size_limit'));
    walk.exhausted = true;
  } else {
    walk.files.push(await readDocument(walk, target, { path, size: metadata.size }));
  }
};

const visit = async (walk: Walk, path: string): Promise<boolean> => {
  if (walk.exhausted) {
    return false;
  }
  if (walk.files.length >= 10000) {
    walk.files.push(unavailable(path, 'count_limit'));
    walk.exhausted = true;
    return false;
  }
  try {
    await visitEntry(walk, path);
  } catch (error) {
    walk.files.push(unavailable(path, errorCode(error) === 'ENOENT' ? 'missing' : 'unreadable'));
  }
  return !walk.exhausted;
};

/** Read retained task files only; hashing does not retain bodies during ordinary result reads. */
export const readAnalysisDocuments = async (
  directory: string,
  trial: Pick<TrialRecord, 'harbor_directory' | 'scenario_id'>,
  options: { preparation: boolean; contents?: boolean },
) => {
  const walk: Walk = {
    root: await resolveEvidencePath(directory, '.'),
    files: [],
    bytes: 0,
    exhausted: false,
    contents: options.contents ?? false,
  };
  if (trial.harbor_directory) {
    await visit(walk, join(relative(directory, trial.harbor_directory), 'steps/task/artifacts'));
  }
  if (options.preparation) {
    await visit(walk, join('evidence/preparation', trial.scenario_id));
  }
  return {
    files: walk.files,
    sha256: analysisHash(JSON.stringify(walk.files.map((file) => ({ ...file, text: null })))),
  };
};
