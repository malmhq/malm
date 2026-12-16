import { request } from 'node:http';
import type { IncomingMessage } from 'node:http';
import { parseJson } from '@malm/contracts';
import type { JsonValue } from '@malm/contracts';
import type { z } from 'zod';
import { OwnedContainerError, containerEngineVersionSchema } from './containers.schema.ts';
type EngineCall<T extends z.ZodType> = {
  method: 'GET' | 'POST' | 'DELETE';
  path: string;
  body: JsonValue | null;
  result: T;
  expectedStatus?: number;
  timeout?: number;
};
type EngineOutcome<V> = {
  fail: (status: number | null, uncertain: boolean) => void;
  succeed: (value: V) => void;
  isSettled: () => boolean;
};

// Lowest API version every caller needs (container inspect) that Docker 29.0 daemons still accept (min 1.44).
export const ENGINE_API_PREFIX = '/v1.44';

const encodeEnginePayload = (path: string, body: JsonValue | null) => {
  if ((!path.startsWith(`${ENGINE_API_PREFIX}/`) && path !== '/version') || path.includes('\0')) {
    throw new OwnedContainerError('OWNED_CONTAINER_INVALID');
  }
  const payload = body === null ? null : Buffer.from(JSON.stringify(body));
  if (payload && payload.length > 1024 ** 2) {
    throw new OwnedContainerError('OWNED_CONTAINER_INVALID');
  }
  return payload;
};

const collectEngineResponse = <T extends z.ZodType>(
  response: IncomingMessage,
  call: EngineCall<T>,
  outcome: EngineOutcome<z.infer<T>>,
) => {
  const status = response.statusCode ?? 0;
  const uncertain = call.method !== 'GET';
  if (status !== (call.expectedStatus ?? 200)) {
    response.resume();
    outcome.fail(status, uncertain && status >= 500);
    return;
  }
  const chunks: Buffer[] = [];
  let bytes = 0;
  response.on('data', (chunk: Buffer) => {
    bytes += chunk.length;
    if (bytes > 2 * 1024 ** 2) {
      response.destroy();
      outcome.fail(status, uncertain);
    } else {
      chunks.push(chunk);
    }
  });
  response.on('error', () => {
    outcome.fail(status, uncertain);
  });
  response.on('aborted', () => {
    outcome.fail(status, uncertain);
  });
  response.on('end', () => {
    if (outcome.isSettled()) {
      return;
    }
    try {
      outcome.succeed(
        call.result.parse(bytes ? parseJson(Buffer.concat(chunks).toString('utf8')) : null),
      );
    } catch {
      outcome.fail(status, uncertain);
    }
  });
};

const sendEngineRequest = <T extends z.ZodType>(
  call: EngineCall<T>,
  payload: Buffer | null,
): Promise<z.infer<T>> =>
  new Promise((resolve, reject) => {
    let settled = false;
    const uncertain = call.method !== 'GET';
    const outcome: EngineOutcome<z.infer<T>> = {
      fail: (status, isUncertain) => {
        if (!settled) {
          settled = true;
          clearTimeout(deadline);
          reject(
            new OwnedContainerError(
              isUncertain ? 'OWNED_CONTAINER_UNCERTAIN' : 'OWNED_CONTAINER_ENGINE',
              status,
              isUncertain,
            ),
          );
        }
      },
      succeed: (value) => {
        settled = true;
        clearTimeout(deadline);
        resolve(value);
      },
      isSettled: () => settled,
    };
    const connection = request(
      {
        socketPath: '/var/run/docker.sock',
        agent: false,
        path: call.path,
        method: call.method,
        headers: payload
          ? { 'content-type': 'application/json', 'content-length': payload.length }
          : {},
      },
      (response) => {
        collectEngineResponse(response, call, outcome);
      },
    );
    const deadline = setTimeout(() => {
      outcome.fail(null, uncertain);
      connection.destroy();
    }, call.timeout ?? 5000);
    connection.once('error', () => {
      outcome.fail(null, uncertain);
    });
    connection.end(payload);
  });

const rawEngineJson = async <T extends z.ZodType>(call: EngineCall<T>): Promise<z.infer<T>> =>
  sendEngineRequest(call, encodeEnginePayload(call.path, call.body));
export const assertSupportedEngine = async () =>
  rawEngineJson({
    method: 'GET',
    path: '/version',
    body: null,
    result: containerEngineVersionSchema,
  });
export const engineJson = async <T extends z.ZodType>(call: EngineCall<T>): Promise<z.infer<T>> => {
  if (call.method !== 'GET') {
    await assertSupportedEngine();
  }
  return rawEngineJson(call);
};
