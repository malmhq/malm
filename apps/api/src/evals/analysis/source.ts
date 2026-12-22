import type { z } from 'zod';
import { analysisSourceIdentity } from '@malm/eval-contracts';
import type { analysisPreparationSchema } from '@malm/eval-contracts';
import type { AnalysisStoredSource } from './analysis.schema.ts';

/**
 * A ready source stays current while the execution owns its request. A finalized one is current
 * only while it is the request and the acknowledged result head.
 */
export const analysisSourceCurrent = (
  source: AnalysisStoredSource,
  current: {
    result_head: { manifest_sha256: string } | null;
    work_request: { request_id: string };
  },
) => {
  const identity = analysisSourceIdentity(source);
  return 'kind' in source
    ? current.work_request.request_id === identity.request_id
    : current.result_head?.manifest_sha256 === identity.sha256 &&
        current.work_request.request_id === identity.request_id;
};

/** The prepared source omits `config`, which is already a sibling field of the preparation. */
export const analysisPreparationSource = (
  source: AnalysisStoredSource,
): z.infer<typeof analysisPreparationSchema>['source'] =>
  'kind' in source
    ? { kind: 'ready', scope: source.scope, selection: source.selection, entries: source.entries }
    : source.manifest;
