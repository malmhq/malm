import {
  controllerSavedArtifactParamsSchema,
  controllerSavedParamsSchema,
} from '../results.schema.ts';
import { requestTransferSignal } from '../../transfer.ts';
import { sendArtifactAttachment } from '../../attachments.ts';
import {
  readControllerSavedResultRow,
  readControllerSavedCheckpoint,
} from '../controller-saved.ts';
import {
  base,
  executionParams,
  notFound,
  privateJson,
  type ResultRoutes,
} from './route-support.ts';

export const savedGradeRoutes = (routes: ResultRoutes) => {
  const { api, withTenant, store, bucket } = routes;
  const savedRoot = `${base}/trials/:trialId/attempts/:attempt/grades/:gradeId`;
  for (const artifact of [false, true]) {
    api.get(
      `${savedRoot}/${artifact ? 'artifacts/:index' : 'checkpoint'}`,
      {
        config: { access: 'organization' },
        schema: {
          summary: artifact ? 'Download one grade artifact.' : 'Read the grade checkpoint.',
        },
      },
      async (request, reply) => {
        const parsed = (
          artifact ? controllerSavedArtifactParamsSchema : controllerSavedParamsSchema
        ).parse(request.params);
        const scope = await executionParams(routes, request);
        const params = {
          ...parsed,
          evaluationId: scope.evaluationId,
          executionId: scope.executionId,
        };
        const row = await withTenant(request, (client, org) =>
          readControllerSavedResultRow(client, {
            org: org.id,
            evaluation: params.evaluationId,
            execution: params.executionId,
            trial: params.trialId,
            attempt: params.attempt,
            gradeId: params.gradeId,
          }),
        );
        const transfer = requestTransferSignal(request, reply);
        const { signal } = transfer;
        try {
          const manifest = await readControllerSavedCheckpoint({ store, bucket, row, signal });
          if (!artifact) {
            return await privateJson(reply).send(manifest);
          }
          const index = controllerSavedArtifactParamsSchema.parse(request.params).index;
          const file = manifest.files[index];
          if (!file) {
            throw notFound('Saved grade artifact not found.');
          }
          const body = await store.readVerified(
            {
              bucket,
              key: `${row.prefix}/objects/${file.sha256}`,
              bytes: file.bytes,
              sha256: file.sha256,
            },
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
