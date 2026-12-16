import { EvaluationError } from '../../../../execution/errors.ts';
import { sourceErrors } from '../../../source-errors.ts';
import { request } from 'node:https';
import type { IncomingMessage } from 'node:http';
import { assertExecutableUrl } from './destination.ts';
import type { resolveExecutableDestination } from './destination.ts';

export const MAX_EXECUTABLE_BYTES = 128 * 1024 ** 2;

const isRedirect = (status: number) => [301, 302, 303, 307, 308].includes(status);

const assertPermittedResponse = (response: IncomingMessage, status: number) => {
  const encoding = response.headers['content-encoding'];
  if (status < 200 || status >= 300 || (encoding && encoding !== 'identity')) {
    throw new EvaluationError(sourceErrors.executableResponseRefused());
  }
};

const declaredLength = (response: IncomingMessage) => {
  const length = response.headers['content-length'];
  if (
    length !== undefined &&
    (!/^\d+$/u.test(length) ||
      !Number.isSafeInteger(Number(length)) ||
      Number(length) > MAX_EXECUTABLE_BYTES)
  ) {
    throw new EvaluationError(sourceErrors.executableTooLarge());
  }
  return length;
};

const readBody = async (response: IncomingMessage, length: string | undefined) => {
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  for await (const chunk of response) {
    if (!(chunk instanceof Uint8Array)) {
      throw new EvaluationError(sourceErrors.executableBytesInvalid());
    }
    bytes += chunk.byteLength;
    if (bytes > MAX_EXECUTABLE_BYTES) {
      throw new EvaluationError(sourceErrors.executableTooLarge());
    }
    chunks.push(chunk);
  }
  if (length !== undefined && bytes !== Number(length)) {
    throw new EvaluationError(sourceErrors.executableIncomplete());
  }
  return Buffer.concat(chunks);
};

const readResponse = async (response: IncomingMessage) => {
  const status = response.statusCode ?? 0;
  if (isRedirect(status)) {
    const location = response.headers.location;
    if (!location) {
      throw new EvaluationError(sourceErrors.executableRedirectMissing());
    }
    return { location, bytes: null };
  }
  assertPermittedResponse(response, status);
  const length = declaredLength(response);
  return { location: null, bytes: await readBody(response, length) };
};

export const requestExecutable = async (
  url: URL,
  destination: Awaited<ReturnType<typeof resolveExecutableDestination>>,
  signal: AbortSignal,
) => {
  assertExecutableUrl(url);
  signal.throwIfAborted();
  const connection = request(url, {
    method: 'GET',
    agent: false,
    family: destination.family,
    lookup: (_hostname, _options, callback) => {
      callback(null, destination.address, destination.family);
    },
    rejectUnauthorized: true,
    minVersion: 'TLSv1.2',
    signal,
    headers: { accept: 'application/octet-stream', 'accept-encoding': 'identity' },
  });
  try {
    const response = await new Promise<IncomingMessage>((resolve, reject) => {
      connection.once('response', resolve);
      connection.once('error', reject);
      connection.end();
    });
    try {
      return await readResponse(response);
    } finally {
      response.destroy();
    }
  } finally {
    connection.destroy();
  }
};
