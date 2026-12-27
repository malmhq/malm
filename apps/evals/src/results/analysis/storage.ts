import { EvaluationError } from '../../execution/errors.ts';
import { resultsErrors } from '../errors.ts';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseJson } from '@malm/contracts';
import {
  savedAnalysisSchema,
  type SavedAnalysis,
  type EvaluationAnalysis,
} from '@malm/eval-contracts';
import { loadAnalystSettings } from './settings.ts';
import { analysisStateSchema } from './analyze.schema.ts';

/** Publish a complete private file without exposing a partial JSON record. */
export const writeAnalysisFile = async (path: string, contents: string) => {
  const pending = `${path}.${randomUUID()}.pending`;
  await writeFile(pending, contents, { flag: 'wx', mode: 0o600 });
  await rename(pending, path);
};

export const readAnalysisState = async (directory: string) => {
  const text = await readFile(join(directory, 'analysis/state.json'), 'utf8').catch(
    (error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') {
        return null;
      }
      throw error;
    },
  );
  return text === null
    ? { latest: null, successful: null }
    : analysisStateSchema.parse(parseJson(text));
};

export const readAnalysisRecord = async (directory: string, id: string) => {
  const key = savedAnalysisSchema.shape.analysis_id.parse(id);
  const record = savedAnalysisSchema.parse(
    parseJson(await readFile(join(directory, 'analysis', key, 'record.json'), 'utf8')),
  );
  if (record.analysis_id !== key) {
    throw new EvaluationError(resultsErrors.analysisIdentityMismatch());
  }
  return record;
};

export const saveAnalysisRecord = async (directory: string, record: SavedAnalysis) => {
  const value = savedAnalysisSchema.parse(record);
  const root = join(directory, 'analysis', value.analysis_id);
  await mkdir(root, { recursive: true, mode: 0o700 });
  const state = await readAnalysisState(directory);
  await writeAnalysisFile(join(root, 'record.json'), JSON.stringify(value));
  await writeAnalysisFile(
    join(directory, 'analysis/state.json'),
    JSON.stringify({
      latest: value.analysis_id,
      successful: value.status === 'completed' ? value.analysis_id : state.successful,
    }),
  );
};

const readSuccessful = (
  directory: string,
  state: { latest: string; successful: string | null },
  latest: SavedAnalysis,
) => {
  if (!state.successful) {
    return null;
  }
  return state.successful === state.latest
    ? latest
    : readAnalysisRecord(directory, state.successful);
};

const analysisReason = (matching: boolean, latest: SavedAnalysis, successful: SavedAnalysis) => {
  if (!matching) {
    return 'Evidence or analyst settings changed. Analyze the saved execution again.';
  }
  return latest.analysis_id === successful.analysis_id
    ? null
    : 'Showing the last matching successful analysis; the newer attempt did not complete.';
};

const incompleteView = (
  latest: SavedAnalysis,
  last_attempt: NonNullable<EvaluationAnalysis['last_attempt']>,
): EvaluationAnalysis => ({
  status: latest.status === 'running' ? 'unavailable' : 'failed',
  reason:
    latest.status === 'running'
      ? 'Analysis is unfinished. Check its owner before retrying.'
      : 'Analysis did not complete. Inspect the saved attempt.',
  result: null,
  last_attempt,
});

const matchesCurrent = (successful: SavedAnalysis, source: string) => {
  const settings = loadAnalystSettings(
    {
      harness: successful.reviewer.coding_agent,
      model: successful.reviewer.model,
      // An analysis saved without a host named it in the model string.
      host: successful.reviewer.host ?? successful.reviewer.model.split('/')[0] ?? '',
    },
    successful.reviewer.reasoning_effort ?? null,
  );
  return successful.source_sha256 === source && successful.settings_sha256 === settings.sha256;
};

/** Results remain usable when optional analysis is missing, invalid or out of date. */
export const readAnalysisView = async (
  directory: string,
  source: string,
): Promise<EvaluationAnalysis> => {
  try {
    const state = await readAnalysisState(directory);
    if (!state.latest) {
      return {
        status: 'unavailable',
        reason: 'Analysis has not been run.',
        result: null,
        last_attempt: null,
      };
    }
    const latest = await readAnalysisRecord(directory, state.latest);
    const successful = await readSuccessful(directory, { ...state, latest: state.latest }, latest);
    const last_attempt = { analysis_id: latest.analysis_id, status: latest.status };
    if (!successful?.output) {
      return incompleteView(latest, last_attempt);
    }
    const matching = matchesCurrent(successful, source);
    return {
      status: matching ? 'ready' : 'stale',
      reason: analysisReason(matching, latest, successful),
      result: matching ? successful : null,
      last_attempt,
    };
  } catch {
    return {
      status: 'failed',
      reason: 'Saved analysis is unreadable. Preserve it and inspect the local records.',
      result: null,
      last_attempt: null,
    };
  }
};
