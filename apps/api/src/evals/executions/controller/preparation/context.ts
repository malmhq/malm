import type {
  controllerExecutionActionSchema,
  controllerPreparationRequest,
} from '@malm/eval-contracts';
import type { z } from 'zod';
import type { readControllerActionWork } from '../actions/ownership.ts';
import type { Database } from '../../../../database/connection.ts';
import type { ExecutionControllerConfig } from '../config.schema.ts';
import type { LocalPreparation } from './local.ts';

/** One durable preparation grant: its fixed inputs and what the controller has observed so far. */
export type PreparationContext = {
  config: ExecutionControllerConfig;
  pool: Database;
  action: z.infer<typeof controllerExecutionActionSchema>;
  /** The sealed release this action is pinned to. */
  runtime: ExecutionControllerConfig;
  directory: string;
  unit: string;
  request: ReturnType<typeof controllerPreparationRequest>;
  /** Aborts on shutdown or when the lease can no longer be renewed. */
  signal: AbortSignal;
  /** The controller's own container prepares locally; this is its exit and candidate. */
  local?: LocalPreparation | undefined;
};

/** A grant's inputs before its request exists; its `signal` is the caller's shutdown signal alone. */
export type PreparationGrant = Pick<
  PreparationContext,
  'config' | 'pool' | 'action' | 'runtime' | 'directory' | 'unit' | 'signal'
>;
export type ActionWork = Awaited<ReturnType<typeof readControllerActionWork>>;
