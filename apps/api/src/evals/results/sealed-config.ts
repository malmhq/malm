import { canonicalJson, toJsonValue } from '@malm/contracts';
import type { EvalConfig } from '@malm/eval-contracts';

/**
 * The config hash a run's sealed checkpoints name. A run made before eval.json named a harness
 * and host keeps the hash of the config it ran with, since a migration rewrote the config.
 */
export const sealedConfigHash = (row: {
  config: EvalConfig;
  sealed_config_sha256?: string | null | undefined;
}): string => row.sealed_config_sha256 ?? canonicalJson(toJsonValue(row.config)).hash;
