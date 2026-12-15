import { createHash } from 'node:crypto';
import type { Readable } from 'node:stream';
import { addAbortSignal } from 'node:stream';
import { S3ServiceException } from '@aws-sdk/client-s3';
import type { z } from 'zod';
import type { verifiedObjectSchema } from './objects.schema.ts';
import { objectChunkSchema } from './objects.schema.ts';

export { ObjectStoreError } from '@malm/contracts';
import { ObjectStoreError } from '@malm/contracts';
export const normalizeObjectError = (error: Error, signal?: AbortSignal) => {
  if (signal?.aborted) {
    return new ObjectStoreError(
      signal.reason instanceof DOMException && signal.reason.name === 'TimeoutError'
        ? 'object_store_timeout'
        : 'object_store_cancelled',
    );
  }
  if (error instanceof ObjectStoreError) {
    return error;
  }
  if (error instanceof S3ServiceException && error.$metadata.httpStatusCode === 404) {
    return new ObjectStoreError('object_not_found');
  }
  return new ObjectStoreError('object_store_unavailable');
};
const blockBytes = 65536;

// Blocks of one chunk to release now (the held tail first) and the block to hold next.
const holdLastBlock = (tail: Buffer<ArrayBuffer>, chunk: Uint8Array) => {
  const blocks: Buffer<ArrayBuffer>[] = [];
  for (let offset = 0; offset < chunk.byteLength; offset += blockBytes) {
    blocks.push(Buffer.from(chunk.subarray(offset, offset + blockBytes)));
  }
  const held = blocks.pop();
  if (!held) {
    return { release: [], tail };
  }
  return { release: tail.byteLength ? [tail, ...blocks] : blocks, tail: held };
};

const assertVerified = (
  bytes: number,
  digest: string,
  expected: z.infer<typeof verifiedObjectSchema>,
) => {
  if (bytes !== expected.bytes) {
    throw new ObjectStoreError('object_size_mismatch');
  }
  if (digest !== expected.sha256) {
    throw new ObjectStoreError('object_hash_mismatch');
  }
};

// Hold the final block until validation so a bad stream cannot complete a PUT.
export const checkedObjectStream = async function* (
  source: Readable,
  expected: z.infer<typeof verifiedObjectSchema>,
  signal?: AbortSignal,
) {
  if (signal) {
    addAbortSignal(signal, source);
  }
  try {
    let bytes = 0;
    const hash = createHash('sha256');
    let tail = Buffer.alloc(0);
    for await (const value of source) {
      const chunk = objectChunkSchema.parse(value);
      bytes += chunk.byteLength;
      if (bytes > expected.bytes) {
        throw new ObjectStoreError('object_size_mismatch');
      }
      hash.update(chunk);
      const held = holdLastBlock(tail, chunk);
      yield* held.release;
      tail = held.tail;
    }
    assertVerified(bytes, hash.digest('hex'), expected);
    if (tail.byteLength) {
      yield tail;
    }
  } catch (error) {
    throw normalizeObjectError(error instanceof Error ? error : new Error(), signal);
  } finally {
    source.destroy();
  }
};
