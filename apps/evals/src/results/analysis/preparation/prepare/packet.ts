import { EvaluationError } from '../../../../execution/errors.ts';
import { resultsErrors } from '../../../errors.ts';
import { parseJson, sha256 } from '@malm/contracts';
import type { analysisPacketSchema } from '../../input/packet.schema.ts';
import type { z } from 'zod';
import type { AnalysisInput, Capture, RetainedDocument, SourceIdentity } from './types.ts';

type Packet = z.infer<typeof analysisPacketSchema>;
type Selection = { selected: number; total: number; unavailable: Array<{ reason: string }> };

const CHUNK_CHARS = 3800;

export const describeReadySelection = (selection: Selection): string => {
  const reasons = new Map<string, number>();
  for (const item of selection.unavailable) {
    reasons.set(item.reason, (reasons.get(item.reason) ?? 0) + 1);
  }
  const detail = [...reasons.entries()]
    .map(([reason, count]) => `${reason}: ${String(count)}`)
    .join(', ');
  return `Ready source: ${String(selection.selected)} of ${String(selection.total)} selected trials; ${String(selection.total - selection.selected)} not analyzed${detail ? ` (${detail})` : ''}.`;
};

export const attachCriteria = (packet: Packet, config: AnalysisInput['config']): void => {
  packet.criteria = packet.observations.map((observation) => {
    const scenario = config.scenarios.find((item) => item.id === observation.scenario_id);
    return {
      trial_id: observation.trial_id,
      requirements: (scenario?.requirements ?? []).map((item) => parseJson(JSON.stringify(item))),
      expectations: (scenario?.expectations ?? []).map((item) => parseJson(JSON.stringify(item))),
    };
  });
};

export const documentText = (document: RetainedDocument): string =>
  `Retained file: ${document.path}\n\n${document.text}`;

export const attachDocumentEvidence = (packet: Packet, documents: RetainedDocument[]): void => {
  for (const [index, document] of documents.entries()) {
    const observation = packet.observations.find(
      (item) => item.source_trial_id === document.trial_id,
    );
    if (!observation) {
      throw new EvaluationError(resultsErrors.documentHasNoTrial());
    }
    const text = documentText(document);
    const locator = `documents/file-${String(index)}.txt`;
    for (let offset = 0; offset < Math.max(1, text.length); offset += CHUNK_CHARS) {
      packet.evidence.push({
        id: 'document-' + String(packet.evidence.length),
        trial_id: observation.trial_id,
        grade_id: null,
        kind: 'artifact',
        locator: locator + '/chars/' + String(offset),
        support: 'recorded_result',
        source_sha256: sha256(Buffer.from(text)),
        // A cut can halve a surrogate pair, which canonical JSON rejects.
        excerpt: text.slice(offset, offset + CHUNK_CHARS).toWellFormed(),
        truncated: text.length > CHUNK_CHARS,
      });
    }
  }
};

const gradeIdOf = (capture: Capture): string | null =>
  (capture.baseline?.attempt.grade ?? capture.source.attempts[0]?.grade)
    ?.split('/')
    .at(-1)
    ?.replace(/\.json$/u, '') ?? null;

const isUnavailableResult = (
  input: AnalysisInput,
  sourceTrialId: string | undefined,
  kind: string,
): boolean =>
  kind === 'result' && input.unavailable.some((item) => item.trial_id === sourceTrialId);

const originOf = (capture: Capture, checkpointSha256: string, identity: SourceIdentity) => ({
  org_id: identity.org_id,
  evaluation_id: identity.evaluation_id,
  execution_id: identity.execution_id,
  parent_request_id: identity.request_id,
  request_id: capture.source.request_id,
  trial_id: capture.entry.trial_id,
  attempt: capture.entry.attempt,
  checkpoint_sha256: checkpointSha256,
  grading_checkpoint_sha256: capture.entry.grading_revision?.checkpoint.sha256 ?? null,
});

/** Pin each citation to the immutable source attempt it came from. */
export const attachEvidenceOrigins = (
  packet: Packet,
  input: AnalysisInput,
  identity: SourceIdentity,
): void => {
  for (const evidence of packet.evidence) {
    const observation = packet.observations.find((item) => item.trial_id === evidence.trial_id);
    const sourceTrialId = observation?.source_trial_id;
    const capture = input.trials.find((item) => item.entry.trial_id === sourceTrialId);
    if (!capture?.entry.checkpoint) {
      if (isUnavailableResult(input, sourceTrialId, evidence.kind)) {
        continue;
      }
      throw new EvaluationError(resultsErrors.citationHasNoSource());
    }
    evidence.grade_id = gradeIdOf(capture);
    evidence.origin = originOf(capture, capture.entry.checkpoint.sha256, identity);
  }
};

export const assertTransportCapacity = (
  files: Array<{ text: string }>,
  archiveText: string,
): void => {
  const total = files.reduce(
    (sum, file) => sum + Buffer.byteLength(file.text),
    Buffer.byteLength(archiveText),
  );
  if (
    files.some((file) => Buffer.byteLength(file.text) > 32 * 1024 ** 2) ||
    files.length + 2 > 512 ||
    total > 128 * 1024 ** 2
  ) {
    throw new EvaluationError(resultsErrors.evidenceExceedsTransport());
  }
};
