import { readFile, realpath, stat } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { tryParseJson } from '@malm/contracts';
import type { z } from 'zod';
import { enoentErrorSchema } from './read-evidence-file.schema.ts';
import type { evidenceSourceSchema } from './read-evidence-file.schema.ts';

export type EvidenceSource<T> = z.infer<ReturnType<typeof evidenceSourceSchema<z.ZodType<T>>>>;

/** Signals that an evidence path escapes the execution directory; handled in this file. */
class OutsideExecutionError extends Error {
  constructor() {
    super('outside_run');
  }
}

export const resolveEvidencePath = async (
  executionDirectory: string,
  path: string,
): Promise<string> => {
  const root = await realpath(executionDirectory);
  if (isAbsolute(path)) {
    throw new OutsideExecutionError();
  }
  const lexical = relative(root, resolve(root, path));
  if (lexical === '..' || lexical.startsWith(`..${sep}`)) {
    throw new OutsideExecutionError();
  }
  const target = await realpath(resolve(root, path));
  const resolved = relative(root, target);
  if (resolved === '..' || resolved.startsWith(`..${sep}`) || isAbsolute(resolved)) {
    throw new OutsideExecutionError();
  }
  return target;
};

/** Evidence bodies above this size are not read into memory at all. */
const maximumEvidenceBytes = 64 * 1024 * 1024;

const unreadableSource = (error: unknown, path: string, active: boolean): EvidenceSource<never> => {
  if (error instanceof OutsideExecutionError) {
    return { status: 'unavailable', path, reason: 'outside_run' };
  }
  const missing = enoentErrorSchema.safeParse(error).success;
  return {
    status: active && missing ? 'pending' : 'unavailable',
    path,
    reason: missing ? 'missing' : 'unreadable',
  };
};

/** Private evidence bytes: callers must not print raw artifacts as safe CLI diagnostics. */
export const readArtifact = async (
  executionDirectory: string,
  path: string,
  active = false,
): Promise<EvidenceSource<Buffer>> => {
  try {
    const target = await resolveEvidencePath(executionDirectory, path);
    const metadata = await stat(target);
    if (!metadata.isFile()) {
      return { status: 'unavailable', path, reason: 'not_file' };
    }
    if (metadata.size > maximumEvidenceBytes) {
      return { status: 'unavailable', path, reason: 'too_large' };
    }
    return { status: 'available', path, data: await readFile(target) };
  } catch (error) {
    return unreadableSource(error, path, active);
  }
};

export const readEvidenceJson = async <T>(
  executionDirectory: string,
  path: string,
  options: { schema: z.ZodType<T>; active: boolean },
): Promise<EvidenceSource<T>> => {
  const { schema, active } = options;
  const source = await readArtifact(executionDirectory, path, active);
  if (source.status !== 'available') {
    return source;
  }
  try {
    return {
      status: 'available',
      path,
      data: schema.parse(tryParseJson(source.data.toString('utf8'))),
    };
  } catch {
    return { status: active ? 'pending' : 'unavailable', path, reason: 'invalid' };
  }
};
