import { join } from 'node:path';
import type { z } from 'zod';
import { InvariantError, canonicalJson, toJsonValue } from '@malm/contracts';
import type { ObjectStore } from '@malm/object-storage';
import type { Database } from '../../../database/connection.ts';
import { analysisSourceIdentity } from '@malm/eval-contracts';
import type { analysisRowSchema } from '../analysis.schema.ts';
import { analysisControllerScope, withAnalysisController } from '../controller.ts';
import { resolveAnalysisRuntime, analysisStateRoot } from './runtime.ts';
import { readControllerSandboxRoute } from '../../executions/controller/sandbox/selection.ts';
import type { ExecutionControllerConfig } from '../../executions/controller/config.schema.ts';

export type AnalysisRequest = {
  config: ExecutionControllerConfig;
  pool: Database;
  store: ObjectStore;
  row: z.infer<typeof analysisRowSchema>;
  /** Aborts when the analysis is cancelled or its drain deadline expires. */
  signal: AbortSignal;
  /** Aborts on controller shutdown; no placement or model launch may follow it. */
  shutdown: AbortSignal;
};

/** Pin the runtime, create the private state root and derive everything one job shares. */
export const openAnalysisJob = async (request: AnalysisRequest) => {
  const { config, pool, row, signal, shutdown } = request;
  if (!row.controller_id || !row.artifact_sha256) {
    throw new InvariantError('Analysis needs its durable owner and pinned runtime.');
  }
  const identity = analysisSourceIdentity(row.source);
  const scope = analysisControllerScope(row, row.controller_id);
  const runtime = await resolveAnalysisRuntime({
    config,
    pool,
    scope,
    artifactSha256: row.artifact_sha256,
  });
  const hash = canonicalJson(toJsonValue(scope)).hash.slice(0, 32);
  const root = await analysisStateRoot(config, hash);
  const lifetime = new AbortController();
  const heartbeatLifetime = new AbortController();
  const workSignal = AbortSignal.any([signal, lifetime.signal]);
  const sandboxRoute = await readControllerSandboxRoute(pool, row.org_id);
  return {
    ...request,
    row: { ...row, controller_id: row.controller_id, artifact_sha256: row.artifact_sha256 },
    identity,
    scope,
    runtime,
    root,
    directory: join(root, 'runtime'),
    unit: 'malm-analysis-' + hash,
    // Every analysis child runs inside this controller; a provider review runs in its sandbox.
    sandboxMode: sandboxRoute.mode,
    /** The provider the analyst runs in; null when its sandbox has no header proxy. */
    sandboxProvider: sandboxRoute.provider,
    sandboxHeaderProxy: sandboxRoute.headerProxy,
    /** Set just before the analyst child starts, so a later failure never claims no model ran. */
    analyst: { launched: false },
    lifetime,
    heartbeatLifetime,
    heartbeatSignal: AbortSignal.any([signal, heartbeatLifetime.signal]),
    workSignal,
    // Preparation launches no model, so shutdown stops it at once; a restart reruns the row.
    prepareSignal: AbortSignal.any([workSignal, shutdown]),
  };
};

export type AnalysisJob = Awaited<ReturnType<typeof openAnalysisJob>>;

export const currentAnalysis = ({ pool, scope }: Pick<AnalysisJob, 'pool' | 'scope'>) =>
  withAnalysisController(pool, scope, (_client, value) => Promise.resolve(value));

export type ObservedAnalysis = Awaited<ReturnType<typeof currentAnalysis>>;
