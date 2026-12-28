import { createHash } from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { ZodApp } from '../../../openapi/openapi.ts';
import { sql } from 'drizzle-orm';
import type { z } from 'zod';
import { ApiError, ObjectStoreError, objectChunkSchema, parseJson } from '@malm/contracts';
import {
  evaluationResultsArtifactSchema,
  evaluationTraceArtifactSchema,
  executionResultsParamsSchema,
  executionResultsQuerySchema,
  executionResultsResponseSchema,
  executionTraceParamsSchema,
  executionTraceResponseSchema,
  type TrialFacts,
} from '@malm/eval-contracts';
import type { ObjectStore } from '@malm/object-storage';
import { readClaimTimes, readTrialFacts, toResultsResponse } from './response.ts';
import { readP50Duration } from '../../executions/history/list.ts';
import { publicExecutionCopyRowSchema } from './run-results.schema.ts';
import type { Database } from '../../../database/connection.ts';
import type { evaluationRoutes } from '../../definitions/routes.ts';
import { requestTransferSignal } from '../../transfer.ts';
import { withChecks } from './trial-checks.ts';
import { readExecutionEvaluationId } from '../../executions/records.ts';
import {
  readControllerExecutionCheckpoint,
  readControllerExecutionResultRow,
} from '../controller-execution.ts';
import { sendReport } from '../pdf/serve/send-report.ts';

const executionPath = '/v1/orgs/:orgId/executions/:executionId';
export const runResultsApiPath = `${executionPath}/results`;
export const runTraceApiPath = `${executionPath}/traces/:trialId`;

type ExecutionResultsOptions = {
  pool: Database;
  withTenant: Parameters<typeof evaluationRoutes>[1];
  principalOrg: (request: FastifyRequest) => string | undefined;
  store: ObjectStore;
  bucket: string;
  /** Unset: no public copy can be read, so the public path answers 404. */
  publicationBucket: string | undefined;
  /** Where the web app is served; unset: a PDF has no links. */
  webOrigin: string | undefined;
};

/** What only a member's read has beside the stored file. */
type Member = {
  facts: ReadonlyMap<string, TrialFacts>;
  claims: Awaited<ReturnType<typeof readClaimTimes>>;
  p50_duration_ms: number | null;
  scenarios: Parameters<typeof withChecks>[1];
};

/** What each route reads: the file's path inside a run and the contract it must satisfy. */
type Document = {
  path: string;
  schema: z.ZodType;
  /** Set when the response adds to the stored file; `member` is absent for public readers. */
  respond?: (value: unknown, member?: Member) => unknown;
  notFound: { code: 'EXECUTION_RESULTS_NOT_FOUND' | 'EXECUTION_TRACE_NOT_FOUND'; message: string };
};

/** The validated target of one request, with what it needs to be read. */
type Read = {
  options: ExecutionResultsOptions;
  request: FastifyRequest;
  signal: AbortSignal;
  target: { document: Document; orgId: string; executionId: string };
};

const notFound = ({ notFound: { code, message } }: Document) =>
  new ApiError({ status: 404, code, message });

const etagMatches = (header: string | undefined, etag: string) =>
  header !== undefined &&
  header.split(',').some((tag) => ['*', etag].includes(tag.trim().replace(/^W\//u, '')));

/** Streams nothing: both documents are bounded JSON, so the body is read whole and hashed for its ETag. */
const sendJson = (
  request: FastifyRequest,
  reply: FastifyReply,
  document: { etag: string; body: () => Promise<Buffer> },
) => {
  reply.header('ETag', document.etag);
  if (etagMatches(request.headers['if-none-match'], document.etag)) {
    return reply.code(304).send();
  }
  return document.body().then((body) => reply.type('application/json').send(body));
};

const etagOf = (sha256: string) => `"${sha256}"`;

const sendBuilt = (value: unknown) => {
  const body = Buffer.from(JSON.stringify(value));
  return {
    etag: etagOf(createHash('sha256').update(body).digest('hex')),
    body: () => Promise.resolve(body),
  };
};

/** A member reads the run's own stored files, found through its result head. */
const memberDocument = async ({ options, request, signal, target }: Read) => {
  const { document, executionId } = target;
  const found = await options.withTenant(request, async (client, org) => {
    const evaluationId = await readExecutionEvaluationId(client, org.id, executionId);
    const row = await readControllerExecutionResultRow(client, {
      org: org.id,
      evaluation: evaluationId,
      execution: executionId,
    });
    return (
      row && {
        ...row,
        facts: document.respond
          ? await readTrialFacts(client, org.id, executionId)
          : new Map<string, TrialFacts>(),
        claims: document.respond ? await readClaimTimes(client, org.id, executionId) : new Map(),
        p50_duration_ms: document.respond
          ? await readP50Duration(client, org.id, executionId)
          : null,
      }
    );
  });
  if (!found) {
    throw notFound(document);
  }
  const manifest = await readControllerExecutionCheckpoint(options, found, signal);
  const file = manifest.files.find((entry) => entry.path === document.path);
  if (!file) {
    throw notFound(document);
  }
  const stored = async () => {
    const stream = await options.store.readVerified(
      { bucket: options.bucket, key: `${found.prefix}/objects/${file.sha256}`, ...file },
      signal,
    );
    const chunks: Buffer[] = [];
    for await (const chunk of stream) {
      chunks.push(Buffer.from(objectChunkSchema.parse(chunk)));
    }
    return Buffer.concat(chunks);
  };
  return document.respond
    ? sendBuilt(document.respond(parseJson((await stored()).toString('utf8')), found))
    : { etag: etagOf(file.sha256), body: stored };
};

/** Anyone else reads only the public copy; a private, missing or unfinished run is one 404. */
const publicDocument = async ({ options, signal, target }: Read) => {
  const { document, orgId, executionId } = target;
  const result = await options.pool.execute(
    sql`SELECT copy_prefix FROM malm.public_run_copy(${orgId}::uuid, ${executionId}::uuid)`,
  );
  const copy = publicExecutionCopyRowSchema.safeParse(result.rows[0]);
  const prefix = `orgs/${orgId}/executions/${executionId}/`;
  // The copy is read only under the run's own prefix, whatever the row says.
  if (!options.publicationBucket || !copy.success || copy.data.copy_prefix !== prefix) {
    throw notFound(document);
  }
  const value = await options.store
    .readJson(
      { bucket: options.publicationBucket, key: `${prefix}${document.path}` },
      document.schema,
      {
        maxBytes: 2 * 1024 * 1024,
        signal,
      },
    )
    .catch((error: unknown) => {
      throw error instanceof ObjectStoreError && error.code === 'object_not_found'
        ? notFound(document)
        : error;
    });
  return sendBuilt(document.respond ? document.respond(value) : value);
};

const route = (
  api: ZodApp,
  options: ExecutionResultsOptions,
  {
    path,
    summary,
    response,
    querystring,
    load,
  }: {
    path: string;
    summary: string;
    response: z.ZodType;
    /** Set on the route that can also answer with a file. */
    querystring?: typeof executionResultsQuerySchema;
    load: (request: FastifyRequest) => Read['target'];
  },
) => {
  api.get(
    path,
    {
      exposeHeadRoute: false,
      config: { access: 'public_run' },
      schema: { summary, response: { 200: response }, ...(querystring ? { querystring } : {}) },
    },
    async (request, reply) => {
      // Headers go on before any await so an error reply is not cacheable either.
      reply
        .header('Cache-Control', 'private, no-cache')
        .header('X-Content-Type-Options', 'nosniff');
      const target = load(request);
      const format = querystring?.parse(request.query).format;
      const transfer = requestTransferSignal(request, reply);
      try {
        // Only a caller of this very organization is a member here; everyone else, signed in or not, is public.
        const member = options.principalOrg(request) === target.orgId;
        const read = { options, request, signal: transfer.signal, target };
        if (format === 'pdf') {
          // Members only: anyone else gets what a private run answers, public or not.
          if (!member) {
            throw notFound(target.document);
          }
          const results = await (await memberDocument(read)).body();
          return await sendReport(reply, { ...read, ...target, results });
        }
        const document = await (member ? memberDocument : publicDocument)(read);
        if (format === 'json') {
          reply.header('Content-Disposition', 'attachment; filename="results.json"');
        }
        return await sendJson(request, reply, document);
      } finally {
        transfer.close();
      }
    },
  );
};

export const runResultsRoutes = (api: ZodApp, options: ExecutionResultsOptions) => {
  route(api, options, {
    path: runResultsApiPath,
    summary:
      "Read the run's results. A member of the organization reads the stored file; anyone else reads the public copy. `format=json` sends them as a file to save; `format=pdf` sends a PDF report, to members only.",
    response: executionResultsResponseSchema,
    querystring: executionResultsQuerySchema,
    load: (request) => ({
      ...executionResultsParamsSchema.parse(request.params),
      document: {
        path: 'results.json',
        schema: evaluationResultsArtifactSchema,
        respond: (value, member) => {
          const results = evaluationResultsArtifactSchema.parse(value);
          return member
            ? toResultsResponse(withChecks(results, member.scenarios), member)
            : toResultsResponse(results, { facts: new Map() });
        },
        notFound: {
          code: 'EXECUTION_RESULTS_NOT_FOUND',
          message: 'The run has no stored results.',
        },
      },
    }),
  });
  route(api, options, {
    path: runTraceApiPath,
    summary:
      "Read one trial's trace. A member of the organization reads the stored file; anyone else reads the public copy.",
    response: executionTraceResponseSchema,
    load: (request) => {
      const { trialId, ...ids } = executionTraceParamsSchema.parse(request.params);
      return {
        ...ids,
        document: {
          path: `traces/${trialId}.json`,
          schema: evaluationTraceArtifactSchema,
          notFound: {
            code: 'EXECUTION_TRACE_NOT_FOUND',
            message: 'The run has no stored trace for this trial.',
          },
        },
      };
    },
  });
};
