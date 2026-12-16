import type { z } from 'zod';
import type {
  analysisPreparationSchema,
  analysisTrialsSchema,
  analysisSourceIdentity,
  evaluationResultsArtifactSchema,
  gradeSchema,
  runRecordSchema,
  trialRecordSchema,
} from '@malm/eval-contracts';
import type { reader } from '../../../../supervision/capture/files.ts';

export type AnalysisInput = z.infer<typeof analysisPreparationSchema> &
  Pick<z.infer<typeof analysisTrialsSchema>, 'trials' | 'unavailable'>;
export type Capture = AnalysisInput['trials'][number];
export type Attempt = Capture['source']['attempts'][number];
export type Inventory = Capture['source']['files'];
export type SourceIdentity = ReturnType<typeof analysisSourceIdentity>;
export type ResultsTrial = z.infer<
  typeof evaluationResultsArtifactSchema
>['execution']['trials'][number];
export type ExecutionRecord = z.infer<typeof runRecordSchema>;
export type TrialRecord = z.infer<typeof trialRecordSchema>;
export type Grade = z.infer<typeof gradeSchema>;
export type Scenario = AnalysisInput['config']['scenarios'][number];
export type TrialAgent = AnalysisInput['config']['agents']['trials'][number];
export type RetainedFile = Awaited<ReturnType<typeof reader>>;

export interface RetainedDocument {
  trial_id: string;
  path: string;
  text: string;
  sha256: string;
}

/** What projecting the trials gathers beyond the per-trial rows. */
export interface Collected {
  documents: RetainedDocument[];
  omissions: string[];
}

/** Reads one inventory file, rejecting bytes that differ from the acknowledged inventory. */
export type ReadSource = (path: string) => Promise<Buffer>;

export interface TrialSource {
  capture: Capture;
  attempt: Attempt;
  inventory: Inventory;
  read: ReadSource;
}

export interface TrialExecution {
  config: AnalysisInput['config'];
  directory: string;
  identity: SourceIdentity;
  projection: string;
  collected: Collected;
}

export interface NativeRecords {
  execution: ExecutionRecord;
  trial: TrialRecord;
}
