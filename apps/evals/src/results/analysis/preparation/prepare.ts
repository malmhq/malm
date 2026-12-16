import { EvaluationError } from '../../../execution/errors.ts';
import { resultsErrors } from '../../errors.ts';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { analysisSourceIdentity } from '@malm/eval-contracts';
import { prepareBundleAnalysis } from '../bundles/prepare.ts';
import { archiveAnalysisPacket } from '../input/archive.ts';
import { writeAnalysisFile } from '../storage.ts';
import {
  assertTransportCapacity,
  attachCriteria,
  attachDocumentEvidence,
  attachEvidenceOrigins,
  describeReadySelection,
  documentText,
} from './prepare/packet.ts';
import { projectTrial } from './prepare/project-trial.ts';
import { buildResultsArtifact } from './prepare/results-artifact.ts';
import { unavailableTrialRow } from './prepare/trial-row.ts';
import type {
  AnalysisInput,
  Collected,
  ResultsTrial,
  ExecutionRecord,
  SourceIdentity,
  TrialExecution,
} from './prepare/types.ts';

const projectRetainedTrials = async (input: AnalysisInput, run: TrialExecution) => {
  const trials: ResultsTrial[] = [];
  let first: ExecutionRecord | undefined;
  for (const capture of input.trials) {
    const projected = await projectTrial(capture, run);
    first ??= projected.execution;
    trials.push(projected.row);
  }
  return { first, trials };
};

const addUnavailableTrials = (
  input: AnalysisInput,
  scope: { trials: ResultsTrial[]; collected: Collected },
): void => {
  for (const entry of input.unavailable) {
    const agent = input.config.agents.trials[entry.coding_agent_index];
    if (!agent || entry.checkpoint) {
      throw new EvaluationError(resultsErrors.trialMetadataInconsistent());
    }
    scope.trials.push(unavailableTrialRow(entry, agent));
    scope.collected.omissions.push(
      entry.trial_id + ': no retained native checkpoint; outcome and behavior are not inferred.',
    );
  }
};

const sourceStatus = (source: AnalysisInput['source']) =>
  'kind' in source ? ('running' as const) : source.status;

const readySource = (source: AnalysisInput['source']) => ('kind' in source ? source : null);

const gradingPolicy = (ready: boolean): string =>
  ready
    ? 'Ready-trial selection of acknowledged cloud attempts and selected grading revisions at request time; coverage is partial and no regrading.'
    : 'Exact acknowledged cloud attempts and selected grading revisions; no regrading.';

/** Project exactly the acknowledged attempts; retained bodies remain immutable and hash checked. */
export const prepareAnalysis = async (input: AnalysisInput) => {
  const identity: SourceIdentity = analysisSourceIdentity(input.source);
  const ready = readySource(input.source);
  const projection = join(input.directory, 'projection');
  await mkdir(projection, { recursive: true, mode: 0o700 });
  const collected: Collected = { documents: [], omissions: [] };
  const run: TrialExecution = {
    config: input.config,
    directory: input.directory,
    identity,
    projection,
    collected,
  };
  const { first, trials } = await projectRetainedTrials(input, run);
  if (!first || !trials.length) {
    throw new EvaluationError(resultsErrors.noRetainedEvidence());
  }
  addUnavailableTrials(input, { trials, collected });
  const artifact = buildResultsArtifact(input, {
    identity,
    status: sourceStatus(input.source),
    first,
    trials,
  });
  await writeAnalysisFile(join(projection, 'results.json'), JSON.stringify(artifact));
  const prepared = await prepareBundleAnalysis([projection]);
  const packet = prepared.packet;
  packet.evaluation_id = identity.evaluation_id;
  packet.source_sha256 = input.source_sha256;
  if (ready) {
    packet.omissions.push(describeReadySelection(ready.selection));
  }
  packet.omissions.push(
    ...collected.omissions,
    'Only retained evidence is available. Uncaptured files and agent feedback are not inferred.',
  );
  packet.sources = [
    {
      execution_id: identity.execution_id,
      evaluation_id: identity.evaluation_id,
      interface: artifact.execution.interface,
      candidate: artifact.execution.candidate.name,
      source_sha256: input.source_sha256,
      grading_policy: gradingPolicy(Boolean(ready)),
    },
  ];
  attachCriteria(packet, input.config);
  attachDocumentEvidence(packet, collected.documents);
  attachEvidenceOrigins(packet, input, identity);
  const archive = archiveAnalysisPacket(packet);
  const provenance = JSON.stringify({ source: input.source, trials: input.trials });
  const files = [
    ...archive.files,
    { path: 'sources/checkpoints.json', text: provenance },
    ...collected.documents.map((file, index) => ({
      path: `documents/file-${String(index)}.txt`,
      text: documentText(file),
    })),
  ];
  assertTransportCapacity(files, archive.text);
  return { packet, ...archive, files, redact: prepared.redact };
};
