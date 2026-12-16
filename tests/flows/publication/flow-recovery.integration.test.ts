import { describe, expect, test } from 'vitest';
import { dbUrl } from '../../support/disposable-postgres.fixture.ts';
import { parseBody, promotionResponseSchema, usePublicationFlow } from './flow.fixture.ts';

describe.skipIf(!dbUrl)('publication replay and recovery over real PostgreSQL', () => {
  const flow = usePublicationFlow();
  const { s3, seedEvaluation, seedReportExecution, reportUrl } = flow;

  test('replays an admitted publication without rewriting objects', async () => {
    const { evaluationId, evaluationConfig } = await seedEvaluation();
    const report = await seedReportExecution(evaluationId, evaluationConfig);
    const first = await flow.servers.publicApi.inject({
      method: 'POST',
      url: reportUrl(flow.orgA, 'publish'),
      headers: { authorization: 'Bearer malm_test-a' },
      payload: { subject_kind: 'execution', subject_id: report.executionId, ...report.approval },
    });
    expect(first.statusCode).toBe(200);
    expect(parseBody(promotionResponseSchema, first)).toStrictEqual({
      request_id: report.approval.request_id,
      phase: 'published',
    });
    const writes = s3().puts.map((put) => ({ ...put }));

    const replayed = await flow.servers.publicApi.inject({
      method: 'POST',
      url: reportUrl(flow.orgA, 'publish'),
      headers: { authorization: 'Bearer malm_test-a' },
      payload: { subject_kind: 'execution', subject_id: report.executionId, ...report.approval },
    });
    expect(replayed.statusCode).toBe(200);
    expect(parseBody(promotionResponseSchema, replayed)).toStrictEqual({
      request_id: report.approval.request_id,
      phase: 'published',
    });
    expect(s3().puts).toStrictEqual(writes);
  });
});
