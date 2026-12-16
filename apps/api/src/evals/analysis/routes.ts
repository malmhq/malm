import type { FastifyInstance } from 'fastify';
import { ApiError } from '@malm/contracts';
import { analysisStatusViewSchema } from '@malm/eval-contracts';
import type { ObjectStore } from '@malm/object-storage';
import type { evaluationRoutes } from '../definitions/routes.ts';
import { analysisResourceParamsSchema, analysisArtifactParamsSchema } from './analysis.schema.ts';
import { publicAnalysis, readAnalysis, readAnalysisStatus } from './admission.ts';
import { readAnalysisCheckpoint } from './artifacts.ts';
import { requestTransferSignal } from '../transfer.ts';
import { sendArtifactAttachment } from '../attachments.ts';
import type { BrowserReportAccess } from '../../auth/built-in/browser-session.ts';
import { browserAnalysisUrl } from '../results/http/browser-report.ts';

type AnalysisStatusView = Awaited<ReturnType<typeof publicAnalysis>>;

const viewUrl = async (
  browserReport: BrowserReportAccess | undefined,
  { orgId, analysisId, status }: { orgId: string; analysisId: string; status: AnalysisStatusView },
) =>
  browserReport &&
  status.output &&
  status.released_at !== null &&
  (await browserReport.canLinkToOrganization(orgId))
    ? browserAnalysisUrl(browserReport.reportsOrigin, {
        orgId,
        evaluationId: status.evaluation_id,
        executionId: status.execution_id,
        analysisId,
      })
    : null;

export const analysisRoutes = (
  api: FastifyInstance,
  options: {
    withTenant: Parameters<typeof evaluationRoutes>[1];
    store: ObjectStore;
    bucket: string;
    browserReport?: BrowserReportAccess | undefined;
  },
) => {
  const { withTenant, store, bucket, browserReport } = options;
  const analysisBase = '/v1/orgs/:orgId/analyses/:analysisId';
  const analysisParams = (request: Parameters<typeof withTenant>[0]) =>
    analysisResourceParamsSchema.parse(request.params);
  api.get(analysisBase, { config: { access: 'organization' } }, async (request) => {
    const params = analysisParams(request);
    return withTenant(request, async (client, org) => {
      const status = await publicAnalysis(
        client,
        await readAnalysisStatus(client, org.id, params.analysisId),
      );
      if (request.headers['malm-analysis-view'] !== '1') {
        return status;
      }
      // The view link is opt-in: released strict parsers never receive the extra field.
      return analysisStatusViewSchema.parse({
        ...status,
        view_url: await viewUrl(browserReport, {
          orgId: org.id,
          analysisId: params.analysisId,
          status,
        }),
      });
    });
  });
  for (const artifact of [false, true]) {
    api.get(
      `${analysisBase}/${artifact ? 'artifacts/:index' : 'checkpoint'}`,
      { config: { access: 'organization' } },
      async (request, reply) => {
        const params = (
          artifact ? analysisArtifactParamsSchema : analysisResourceParamsSchema
        ).parse(request.params);
        const row = await withTenant(request, (client, org) =>
          readAnalysis(client, org.id, params.analysisId),
        );
        const transfer = requestTransferSignal(request, reply);
        try {
          const { manifest, prefix } = await readAnalysisCheckpoint({
            store,
            bucket,
            row,
            signal: transfer.signal,
          });
          if (!artifact) {
            return await reply.header('Cache-Control', 'private, no-store').send(manifest);
          }
          const index = analysisArtifactParamsSchema.parse(request.params).index;
          const file = manifest.files[index];
          if (!file) {
            throw new ApiError({
              status: 404,
              code: 'NOT_FOUND',
              message: 'Analysis artifact not found.',
            });
          }
          const body = await store.readVerified(
            { bucket, key: `${prefix}/objects/${file.sha256}`, ...file },
            transfer.signal,
          );
          return await sendArtifactAttachment(
            reply,
            { index, bytes: file.bytes, sha256: file.sha256 },
            body,
          );
        } finally {
          transfer.close();
        }
      },
    );
  }
};
