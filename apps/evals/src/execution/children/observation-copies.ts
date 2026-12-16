import { sha256 } from '@malm/contracts';
import { mtestObservationEvidencePaths } from '@malm/eval-contracts';
import { EvaluationError } from '../errors.ts';
import { childFailures } from './errors.ts';

type CheckpointFile = { path: string; bytes: number; sha256: string };
type Reader = {
  read(path: string, optional?: boolean | 'diagnostic'): Promise<Buffer | null>;
};
type ScenarioConfig = {
  scenarios: ReadonlyArray<{
    id: string;
    requirements?: ReadonlyArray<{ kind: string }> | undefined;
  }>;
};

/** Only a scenario that declares the check may carry controller observation files. */
export const declaresLinearObservation = (config: ScenarioConfig, scenarioId: string): boolean =>
  config.scenarios
    .find((scenario) => scenario.id === scenarioId)
    ?.requirements?.some((requirement) => requirement.kind === 'linear-observation') ?? false;

const readReceipts = async (source: Reader, paths: { before: string; after: string }) => {
  const before = await source.read(paths.before, true);
  const after = await source.read(paths.after, true);
  if (!before && !after) {
    return [];
  }
  if (!before || !after) {
    throw new EvaluationError(childFailures.observationReceiptsMissing);
  }
  if (before.length > 1024 ** 2 || after.length > 1024 ** 2) {
    throw new EvaluationError(childFailures.observationReceiptOversized);
  }
  return [
    [paths.before, before],
    [paths.after, after],
  ] as const;
};

/**
 * Carry the controller-staged observation receipts into the new saved checkpoint so the
 * report and analysis can cite them. The original capture stays untouched; a scenario
 * without the check never reads the fixed paths, and an absent pair leaves the inventory
 * exactly as it was.
 */
export const addControllerObservationCopies = async (
  source: Reader,
  files: Map<string, CheckpointFile>,
  input: { snapshotPath: string; config: ScenarioConfig; scenarioId: string },
) => {
  if (!declaresLinearObservation(input.config, input.scenarioId)) {
    return;
  }
  const receipts = await readReceipts(source, mtestObservationEvidencePaths(input.snapshotPath));
  for (const [path, body] of receipts) {
    files.set(path, { path, sha256: sha256(body), bytes: body.length });
  }
};
