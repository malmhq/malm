import type { FastifyReply, FastifyRequest } from 'fastify';
import { parseJson } from '@malm/contracts';
import { executionResultsResponseSchema } from '@malm/eval-contracts';
import type { ObjectStore } from '@malm/object-storage';
import type { evaluationRoutes } from '../../../definitions/routes.ts';
import { readEvaluationName, readReportAnalysisFile, readReportAnalysisRow } from './analysis.ts';
import { drawReport } from './draw.ts';

type Report = {
  request: FastifyRequest;
  signal: AbortSignal;
  options: {
    withTenant: Parameters<typeof evaluationRoutes>[1];
    store: ObjectStore;
    bucket: string;
    webOrigin: string | undefined;
  };
  executionId: string;
  /** The member's results answer, as the JSON route sends it. */
  results: Buffer;
};

/** A missing or unreadable analysis leaves its section out of the report. */
const readAnalysisOrNothing = async ({ request, signal, options, executionId }: Report) => {
  try {
    const found = await options.withTenant(request, (client, org) =>
      readReportAnalysisRow(client, org.id, executionId),
    );
    return found && (await readReportAnalysisFile(found, { ...options, signal }));
  } catch (error) {
    signal.throwIfAborted();
    request.log.warn({ err: error, execution_id: executionId }, 'PDF without its analysis.');
    return undefined;
  }
};

export const sendReport = async (reply: FastifyReply, report: Report) => {
  const { request, signal, options, executionId } = report;
  const name = await options.withTenant(request, (client, org) =>
    readEvaluationName(client, org.id, executionId),
  );
  const bytes = await drawReport(
    {
      name,
      results: executionResultsResponseSchema.parse(parseJson(report.results.toString('utf8'))),
      analysis: await readAnalysisOrNothing(report),
      webOrigin: options.webOrigin,
    },
    signal,
  );
  return reply
    .header('Content-Disposition', 'attachment; filename="report.pdf"')
    .type('application/pdf')
    .send(bytes);
};
