import { join, relative } from 'node:path';
import type { z } from 'zod';
import { tryParseJson, type JsonValue } from '@malm/contracts';
import type { EvalAuthMethod, ExecutionError, TrialRecord } from '@malm/eval-contracts';
import { harborEvidenceLayout } from '../../evidence/harbor/evidence-layout.ts';
import { readArtifact, resolveEvidencePath } from '../../evidence/utils/read-evidence-file.ts';
import { evalErrors } from '../../execution/errors.ts';
import {
  codexErrorEventSchema,
  codexErrorInfoSchema,
  planModelRejectionSchema,
} from './interruption.schema.ts';

const CODEX_OUTPUT = 'codex.txt';

// These patterns run only on Codex's final `turn.failed` event. Harbor's exception
// message and exception_type are not used: both are derived from the full agent
// stdout, which embeds the scenario prompt and the target's own output.
// A bare "refresh token" mention or an "exceeded retry limit" without 429 is not
// enough to call the plan interrupted.
const SESSION_INVALID_TEXT =
  /(?:access token could not be refreshed|log out and sign in again|unexpected status 401\b)/iu;
const USAGE_LIMIT_TEXT = /(?:\b429\b|too many requests|usage limit|rate limit|quota exceeded)/iu;

type CodexErrorEvent = {
  message: string;
  codexErrorInfo?: JsonValue;
};

/**
 * A plan model rejection is the provider's JSON error embedded in the final
 * `turn.failed` message. Only its structured `code` or `subreason` decides, so a
 * plain 400 without either field stays unclassified.
 */
const classifyModelRejection = (message: string, executionId: string): ExecutionError | null => {
  const value = tryParseJson(message);
  if (value === undefined) {
    return null;
  }
  const rejection = planModelRejectionSchema.safeParse(value);
  if (!rejection.success) {
    return null;
  }
  const { code, subreason } = rejection.data.error;
  return code === 'model_not_found' || subreason === 'model_not_in_accessible_catalog'
    ? evalErrors.planModelUnavailable(executionId)
    : null;
};

const classifyText = (text: string, executionId: string): ExecutionError | null => {
  if (SESSION_INVALID_TEXT.test(text)) {
    return evalErrors.planSessionInvalid(executionId);
  }
  if (USAGE_LIMIT_TEXT.test(text)) {
    return evalErrors.planUsageLimit(executionId);
  }
  return null;
};

const classifyErrorInfo = (
  value: JsonValue | undefined,
  executionId: string,
): ExecutionError | null => {
  const parsed = codexErrorInfoSchema.safeParse(value);
  if (!parsed.success) {
    return null;
  }
  if (typeof parsed.data === 'string') {
    if (parsed.data === 'unauthorized') {
      return evalErrors.planSessionInvalid(executionId);
    }
    return evalErrors.planUsageLimit(executionId);
  }
  for (const detail of Object.values(parsed.data)) {
    if (detail.http_status_code === 401) {
      return evalErrors.planSessionInvalid(executionId);
    }
    if (detail.http_status_code === 429) {
      return evalErrors.planUsageLimit(executionId);
    }
  }
  return null;
};

/** Codex's final `turn.failed` event decides the interruption. */
const classifyCodexEvent = (event: CodexErrorEvent, executionId: string): ExecutionError | null =>
  classifyErrorInfo(event.codexErrorInfo, executionId) ??
  classifyModelRejection(event.message, executionId) ??
  classifyText(event.message, executionId);

const toErrorEvent = (data: z.infer<typeof codexErrorEventSchema>): CodexErrorEvent => {
  const codexErrorInfo = data.error?.codex_error_info ?? data.codex_error_info;
  return {
    message: data.error?.message ?? data.message ?? '',
    ...(codexErrorInfo === undefined ? {} : { codexErrorInfo }),
  };
};

const parseCodexErrorLine = (line: string): CodexErrorEvent | null => {
  const value = tryParseJson(line);
  if (value === undefined) {
    // Codex writes connection diagnostics around the JSON events.
    return null;
  }
  const record = codexErrorEventSchema.safeParse(value);
  if (!record.success) {
    return null;
  }
  return toErrorEvent(record.data);
};

const lastCodexErrorEvent = (text: string): CodexErrorEvent | null => {
  let latest: CodexErrorEvent | null = null;
  for (const line of text.split('\n')) {
    if (!line.trim()) {
      continue;
    }
    latest = parseCodexErrorLine(line) ?? latest;
  }
  return latest;
};

/** Whether Codex's final `turn.failed` event says the plan session no longer works. */
export const planSessionEnded = (text: string, executionId: string): boolean => {
  const event = lastCodexErrorEvent(text);
  return (
    !!event &&
    classifyCodexEvent(event, executionId)?.code === evalErrors.planSessionInvalid(executionId).code
  );
};

/** The plan model rejection in Codex's final `turn.failed` event of a captured output, if any. */
export const readPlanModelRejection = (
  text: string,
  executionId: string,
): ExecutionError | null => {
  const event = lastCodexErrorEvent(text);
  return event ? classifyModelRejection(event.message, executionId) : null;
};

const readLastCodexErrorEvent = async (
  directory: string,
  trialPath: string,
): Promise<CodexErrorEvent | null> => {
  const source = await readArtifact(
    directory,
    join(trialPath, harborEvidenceLayout.taskAgentDirectory, CODEX_OUTPUT),
  );
  return source.status === 'available' ? lastCodexErrorEvent(source.data.toString('utf8')) : null;
};

/**
 * Read an interruption only from plan evidence. API-key executions keep their existing
 * provider-error behavior and never fall back to a plan or vice versa.
 */
export const readTrialInterruption = async (
  directory: string,
  trial: TrialRecord,
  authMethod: EvalAuthMethod,
): Promise<ExecutionError | null> => {
  if (authMethod !== 'chatgpt-plan' || trial.status !== 'failed' || !trial.harbor_directory) {
    return null;
  }
  const trialPath = relative(directory, trial.harbor_directory);
  try {
    await resolveEvidencePath(directory, trialPath);
  } catch {
    return null;
  }
  const event = await readLastCodexErrorEvent(directory, trialPath);
  return event ? classifyCodexEvent(event, trial.execution_id) : null;
};
