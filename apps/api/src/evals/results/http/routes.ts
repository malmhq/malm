import { Readable } from 'node:stream';
import {
  controllerResultPageQuerySchema,
  controllerResultPageResponseSchema,
} from '@malm/eval-contracts';
import type { ZodApp } from '../../../openapi/openapi.ts';
import {
  artifactParamsSchema,
  savedResultQuerySchema,
  attemptDownloadParamsSchema,
  attemptArtifactParamsSchema,
  reportFileParamsSchema,
} from '../results.schema.ts';
import { requestTransferSignal } from '../../transfer.ts';
import { sendArtifactAttachment } from '../../attachments.ts';
import { readInteractiveReportFile, sendInteractiveReportFile } from './interactive-report.ts';
import { readControllerResultRow, readControllerResultCheckpoint } from '../controller.ts';
import {
  readControllerExecutionResultRow,
  readControllerExecutionCheckpoint,
  readControllerResultPage,
} from '../controller-execution.ts';
import { savedGradeRoutes } from './saved-grade-routes.ts';
import {
  base,
  executionParams,
  notFound,
  privateJson,
  readParentRow,
  type ResultRequest,
  type ResultRoutes,
} from './route-support.ts';

/**
 * The parent result for the baseline, else the (historical) trial result.
 * The execution is resolved first so a download holds one pool connection.
 */
const loadExecutionResult = (
  routes: ResultRoutes,
  request: ResultRequest,
  { historical, baseline }: { historical: boolean; baseline: string | undefined },
) =>
  executionParams(routes, request).then((params) =>
    routes.withTenant(request, async (client, org) => {
      if (!historical) {
        const parent = await readControllerExecutionResultRow(
          client,
          { org: org.id, evaluation: params.evaluationId, execution: params.executionId },
          baseline,
        );
        if (parent) {
          return { kind: 'parent' as const, value: parent };
        }
      }
      const selected = historical ? attemptDownloadParamsSchema.parse(request.params) : null;
      const value = await readControllerResultRow(
        client,
        { org_id: org.id, evaluation_id: params.evaluationId, execution_id: params.executionId },
        selected ? { trial_id: selected.trialId, attempt: selected.attempt } : undefined,
      );
      if (baseline && baseline !== value.ref.sha256) {
        throw notFound('Saved evidence not found.');
      }
      return { kind: 'trial' as const, value };
    }),
  );

const readExecutionResultCheckpoint = (
  routes: ResultRoutes,
  row: Awaited<ReturnType<typeof loadExecutionResult>>,
  signal: AbortSignal,
) =>
  row.kind === 'parent'
    ? readControllerExecutionCheckpoint(
        { store: routes.store, bucket: routes.bucket },
        row.value,
        signal,
      )
    : readControllerResultCheckpoint(
        { store: routes.store, bucket: routes.bucket },
        row.value,
        signal,
      );

const executionResultRoutes = (routes: ResultRoutes, historical: boolean) => {
  const { api, store, bucket } = routes;
  const root = historical ? `${base}/trials/:trialId/attempts/:attempt` : base;
  api.get(
    `${root}/checkpoint`,
    {
      config: { access: 'organization' },
      schema: {
        summary: historical ? 'Read the attempt checkpoint.' : 'Read the result checkpoint.',
        querystring: savedResultQuerySchema,
      },
    },
    async (request, reply) => {
      const row = await loadExecutionResult(routes, request, {
        historical,
        baseline: request.query.baseline,
      });
      const transfer = requestTransferSignal(request, reply);
      try {
        return await privateJson(reply).send(
          await readExecutionResultCheckpoint(routes, row, transfer.signal),
        );
      } finally {
        transfer.close();
      }
    },
  );
  api.get(
    `${root}/artifacts/:index`,
    {
      config: { access: 'organization' },
      schema: {
        summary: historical ? 'Download one attempt artifact.' : 'Download one result artifact.',
        querystring: savedResultQuerySchema,
      },
    },
    async (request, reply) => {
      const params = (historical ? attemptArtifactParamsSchema : artifactParamsSchema).parse(
        request.params,
      );
      const row = await loadExecutionResult(routes, request, {
        historical,
        baseline: request.query.baseline,
      });
      const transfer = requestTransferSignal(request, reply);
      try {
        const manifest = await readExecutionResultCheckpoint(routes, row, transfer.signal);
        const file = manifest.files[params.index];
        if (!file) {
          throw notFound('Execution artifact not found.');
        }
        const body =
          'protocol' in manifest &&
          manifest.protocol === 'controller_execution_checkpoint_v1' &&
          file.path === 'report.html'
            ? Readable.from(Buffer.from(manifest.inline_report_html))
            : await store.readVerified(
                {
                  bucket,
                  key: `${row.value.prefix}/objects/${file.sha256}`,
                  bytes: file.bytes,
                  sha256: file.sha256,
                },
                transfer.signal,
              );
        return await sendArtifactAttachment(
          reply,
          { index: params.index, bytes: file.bytes, sha256: file.sha256 },
          body,
        );
      } finally {
        transfer.close();
      }
    },
  );
};

const reportRoutes = (routes: ResultRoutes) => {
  const { api } = routes;
  api.get(
    `${base}/report`,
    {
      config: { access: 'organization' },
      schema: { summary: 'Read the report pointer.', querystring: savedResultQuerySchema },
    },
    async (request, reply) => {
      const params = await executionParams(routes, request);
      const { baseline } = request.query;
      const row = baseline && (await readParentRow(routes, request, { ...params, baseline }));
      if (!row) {
        throw notFound('Report not found.');
      }
      const transfer = requestTransferSignal(request, reply);
      try {
        const file = await readInteractiveReportFile(routes, row, transfer.signal);
        return await privateJson(reply).send({ file });
      } finally {
        transfer.close();
      }
    },
  );
  api.get(
    `${base}/report/files/*`,
    {
      config: { access: 'organization' },
      schema: { summary: 'Download one report file.', querystring: savedResultQuerySchema },
    },
    async (request, reply) => {
      const params = await executionParams(routes, request);
      const { baseline } = request.query;
      const name = reportFileParamsSchema.parse(request.params)['*'];
      const row = baseline && (await readParentRow(routes, request, { ...params, baseline }));
      if (!row) {
        throw notFound('Report not found.');
      }
      const transfer = requestTransferSignal(request, reply);
      try {
        const file = await readInteractiveReportFile(routes, row, transfer.signal);
        if (!file || name !== file.path) {
          throw notFound('Report file not found.');
        }
        return await sendInteractiveReportFile(reply, routes, {
          prefix: row.prefix,
          file,
          signal: transfer.signal,
        });
      } finally {
        transfer.close();
      }
    },
  );
};

const resultPageRoute = (routes: ResultRoutes) => {
  const { api, store, bucket } = routes;
  api.get(
    `${base}/result-pages`,
    {
      config: { access: 'organization' },
      schema: {
        summary: 'Read one page of results.',
        querystring: controllerResultPageQuerySchema,
        response: { 200: controllerResultPageResponseSchema },
      },
    },
    async (request, reply) => {
      const params = await executionParams(routes, request);
      const { query } = request;
      const row = await readParentRow(routes, request, { ...params, baseline: query.baseline });
      if (!row) {
        throw notFound('Parent result index not found.');
      }
      const transfer = requestTransferSignal(request, reply);
      try {
        const page = await readControllerResultPage({ store, bucket }, row, {
          cursor: query.cursor,
          signal: transfer.signal,
        });
        return await privateJson(reply).send({ checkpoint_sha256: row.ref.sha256, page });
      } finally {
        transfer.close();
      }
    },
  );
};

export const resultRoutes = (
  api: ZodApp,
  withTenant: ResultRoutes['withTenant'],
  storage: { store: ResultRoutes['store']; bucket: string },
) => {
  const routes = { api, withTenant, ...storage };
  savedGradeRoutes(routes);
  executionResultRoutes(routes, false);
  executionResultRoutes(routes, true);
  reportRoutes(routes);
  resultPageRoute(routes);
};
