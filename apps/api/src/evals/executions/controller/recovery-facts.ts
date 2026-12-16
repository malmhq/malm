import { join } from 'node:path';
import type { z } from 'zod';
import type { Database } from '../../../database/connection.ts';
import { InvariantError, canonicalJson, toJsonValue } from '@malm/contracts';
import type { ControllerScope } from '@malm/eval-contracts';
import { withControllerAttempt } from './ownership.ts';
import { controllerAttemptDirectory } from './runtime.ts';
import {
  controllerLaunchFactSchema,
  controllerRequestedFactSchema,
  controllerPlacementRequestedSchema,
} from './config.schema.ts';
import type { ExecutionControllerConfig } from './config.schema.ts';
import { optionalControllerFact, saveControllerFact } from './state.ts';
import { controllerRuntimeLocation } from './runtime/paths.ts';

const sameHash = (left: object, right: object) =>
  canonicalJson(toJsonValue(left)).hash === canonicalJson(toJsonValue(right)).hash;

const readAttemptRow = (pool: Database, scope: ControllerScope) =>
  withControllerAttempt(pool, scope, (_client, row) => Promise.resolve(row));

type AttemptRow = Awaited<ReturnType<typeof readAttemptRow>>;

/** The recorded runtime request, which must belong to this exact scope. */
const readRecoveryRuntime = async (
  config: ExecutionControllerConfig,
  scope: ControllerScope,
  root: string,
) => {
  const requested = await optionalControllerFact(
    join(root, 'runtime-requested.json'),
    controllerRequestedFactSchema,
  );
  const runtime = controllerRuntimeLocation(config.CONTROLLER_STATE_DIRECTORY, scope);
  if (
    requested &&
    (requested.unit !== runtime.unit ||
      requested.runtime_directory !== runtime.directory ||
      !sameHash(requested.scope, scope))
  ) {
    throw new InvariantError('Recovery runtime belongs to another original scope.');
  }
  return { requested, runtime };
};

const verifyLaunchFact = (
  scope: ControllerScope,
  row: AttemptRow,
  fact: z.infer<typeof controllerLaunchFactSchema> | null,
) => {
  if (
    fact &&
    (!sameHash(fact.scope, scope) ||
      (row.launch_intent && !sameHash(fact.intent, row.launch_intent)))
  ) {
    throw new InvariantError('Recovery launch differs from its original SQL intent.');
  }
};

/** The launch intent, taken from its pending copy and kept once SQL recorded the intent. */
const readLaunchFact = async (scope: ControllerScope, root: string, row: AttemptRow) => {
  let fact = await optionalControllerFact(
    join(root, 'launch-intent.json'),
    controllerLaunchFactSchema,
  );
  if (!fact && row.launch_intent) {
    fact = await optionalControllerFact(
      join(root, 'launch-intent.json.pending'),
      controllerLaunchFactSchema,
    );
  }
  verifyLaunchFact(scope, row, fact);
  if (fact && row.launch_intent) {
    await saveControllerFact(join(root, 'launch-intent.json'), fact);
  }
  return fact;
};

const readPlacementJournal = async (
  scope: ControllerScope,
  root: string,
  fact: Awaited<ReturnType<typeof readLaunchFact>>,
) => {
  const placement = await optionalControllerFact(
    join(root, 'placement-requested.json'),
    controllerPlacementRequestedSchema,
  );
  if (placement && (!fact || !sameHash(placement, { scope, intent: fact.intent }))) {
    throw new InvariantError('Placement journal differs from its original launch.');
  }
  return placement;
};

/** Reads and checks every recorded fact of an attempt; stops its placed compute runtime. */
export const readRecoveryFacts = async (
  config: ExecutionControllerConfig,
  pool: Database,
  scope: ControllerScope,
) => {
  const root = controllerAttemptDirectory(config, scope);
  const row = await readAttemptRow(pool, scope);
  const { requested, runtime } = await readRecoveryRuntime(config, scope, root);
  const fact = await readLaunchFact(scope, root, row);
  const placement = await readPlacementJournal(scope, root, fact);
  return { config, pool, scope, root, row, requested, runtime, fact, placement };
};

export type RecoveryFacts = Awaited<ReturnType<typeof readRecoveryFacts>>;
