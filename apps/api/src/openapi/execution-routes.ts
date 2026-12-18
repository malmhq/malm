import {
  analysisCheckpointSchema,
  analysisStatusSchema,
  controllerResultPageQuerySchema,
  controllerResultPageResponseSchema,
  executionGradeRequestSchema,
  executionListQuerySchema,
  executionListSchema,
  executionRenderRequestSchema,
  executionResultsResponseSchema,
  executionSchema,
  executionVisibilityRequestSchema,
  executionVisibilityResponseSchema,
  executionSelectionSchema,
  executionSubmissionSchema,
  executionTrialPageSchema,
  executionTraceResponseSchema,
  executionTrialQuerySchema,
  trialAttemptHistoryQuerySchema,
  trialAttemptHistorySchema,
  trialAttemptSummarySchema,
  trialGradeHistorySchema,
  trialGradeSummarySchema,
} from '@malm/eval-contracts';
import { savedResultQuerySchema } from '../evals/results/results.schema.ts';
import type { RouteDescription } from './routes.ts';

const orgs = '/v1/orgs/:orgId';
const execution = `${orgs}/executions/:executionId`;
const trial = `${execution}/trials/:trialId`;
const attempt = `${trial}/attempts/:attempt`;
const grade = `${attempt}/grades/:gradeId`;
const bytes = (): RouteDescription['response'] => ({
  status: 200,
  note: 'The file bytes.',
});
const manifest = (): RouteDescription['response'] => ({
  status: 200,
  note: 'A JSON manifest with no shared schema.',
});
const pinned = savedResultQuerySchema;

export const executionRouteDescriptions: Record<string, RouteDescription> = {
  [`POST ${orgs}/evaluations/:evaluationId/executions/preview`]: {
    summary: 'Preview an execution.',
    body: executionSelectionSchema,
    response: { status: 200, note: 'Preview with blockers; no shared schema.' },
  },
  [`GET ${orgs}/executions`]: {
    summary: 'List executions.',
    query: executionListQuerySchema,
    response: { status: 200, schema: executionListSchema },
  },
  [`POST ${orgs}/executions`]: {
    summary: 'Submit an execution.',
    body: executionSubmissionSchema,
    response: { status: 202, schema: executionSchema },
  },
  [`GET ${execution}`]: {
    summary: 'Read an execution.',
    response: { status: 200, schema: executionSchema },
  },
  [`PUT ${execution}/visibility`]: {
    summary: 'Make an execution public or private.',
    body: executionVisibilityRequestSchema,
    response: { status: 200, schema: executionVisibilityResponseSchema },
  },
  [`POST ${execution}/cancel`]: {
    summary: 'Cancel an execution.',
    response: { status: 200, schema: executionSchema },
  },
  [`POST ${execution}/grade`]: {
    note: 'Returns 200 when the same request is replayed.',
    summary: 'Grade a saved execution again.',
    body: executionGradeRequestSchema,
    response: { status: 202, schema: executionSchema },
  },
  [`POST ${execution}/rerun`]: {
    note: 'Returns 200 when the same request is replayed.',
    summary: 'Rerun trials of a saved execution.',
    body: executionGradeRequestSchema,
    response: { status: 202, schema: executionSchema },
  },
  [`POST ${execution}/render`]: {
    note: 'Returns 200 when the same request is replayed.',
    summary: 'Render the report of a saved execution.',
    body: executionRenderRequestSchema,
    response: { status: 202, schema: executionSchema },
  },
  [`POST ${execution}/review`]: {
    note: 'Returns 200 when the same request is replayed.',
    summary: 'Review a saved execution.',
    body: executionGradeRequestSchema,
    response: { status: 202, schema: executionSchema },
  },
  [`GET ${execution}/checkpoint`]: {
    summary: 'Read the result checkpoint.',
    response: manifest(),
    query: pinned,
  },
  [`GET ${execution}/artifacts/:index`]: {
    query: pinned,
    summary: 'Download one result artifact.',
    response: bytes(),
  },
  [`GET ${execution}/report`]: {
    query: pinned,
    summary: 'Read the report pointer.',
    response: { status: 200, note: '{ file }; no shared schema.' },
  },
  [`GET ${execution}/report/files/*`]: {
    query: pinned,
    summary: 'Download one report file.',
    response: bytes(),
  },
  [`GET ${execution}/results`]: {
    summary:
      "Read the run's results. A member of the organization reads the stored file; anyone else reads the public copy.",
    response: { status: 200, schema: executionResultsResponseSchema },
  },
  [`GET ${execution}/traces/:trialId`]: {
    summary:
      "Read one trial's trace. A member of the organization reads the stored file; anyone else reads the public copy.",
    response: { status: 200, schema: executionTraceResponseSchema },
  },
  [`GET ${execution}/result-pages`]: {
    summary: 'Read one page of results.',
    query: controllerResultPageQuerySchema,
    response: { status: 200, schema: controllerResultPageResponseSchema },
  },
  [`GET ${execution}/trials`]: {
    summary: 'List trials.',
    query: executionTrialQuerySchema,
    response: { status: 200, schema: executionTrialPageSchema },
  },
  [`GET ${trial}`]: {
    summary: 'Read a trial.',
    response: { status: 200, schema: executionTrialPageSchema.shape.items.element },
  },
  [`GET ${trial}/attempts`]: {
    summary: 'List attempts of a trial.',
    query: trialAttemptHistoryQuerySchema,
    response: { status: 200, schema: trialAttemptHistorySchema },
  },
  [`GET ${attempt}`]: {
    summary: 'Read an attempt.',
    response: { status: 200, schema: trialAttemptSummarySchema },
  },
  [`GET ${attempt}/checkpoint`]: {
    query: pinned,
    summary: 'Read the attempt checkpoint.',
    response: manifest(),
  },
  [`GET ${attempt}/artifacts/:index`]: {
    query: pinned,
    summary: 'Download one attempt artifact.',
    response: bytes(),
  },
  [`GET ${attempt}/grades`]: {
    summary: 'List grades of an attempt.',
    query: trialAttemptHistoryQuerySchema,
    response: { status: 200, schema: trialGradeHistorySchema },
  },
  [`GET ${grade}`]: {
    summary: 'Read a grade.',
    response: { status: 200, schema: trialGradeSummarySchema },
  },
  [`GET ${grade}/checkpoint`]: { summary: 'Read the grade checkpoint.', response: manifest() },
  [`GET ${grade}/artifacts/:index`]: { summary: 'Download one grade artifact.', response: bytes() },

  [`GET ${orgs}/analyses/:analysisId`]: {
    summary: 'Read an analysis.',
    response: { status: 200, schema: analysisStatusSchema },
    note: 'With the `malm-analysis-view: 1` header the body also carries `view_url`.',
  },
  [`GET ${orgs}/analyses/:analysisId/checkpoint`]: {
    summary: 'Read the analysis checkpoint.',
    response: { status: 200, schema: analysisCheckpointSchema },
  },
  [`GET ${orgs}/analyses/:analysisId/artifacts/:index`]: {
    summary: 'Download one analysis artifact.',
    response: bytes(),
  },
  [`GET ${orgs}/evaluations/:evaluationId/executions/:executionId/reports/:revision`]: {
    summary: 'Open the report in a browser session.',
    response: { status: 200, note: 'An HTML page; browser session only.' },
  },
  [`GET ${orgs}/evaluations/:evaluationId/executions/:executionId/analyses/:analysisId`]: {
    summary: 'Open the analysis in a browser session.',
    response: { status: 200, note: 'An HTML page; browser session only.' },
  },
};
