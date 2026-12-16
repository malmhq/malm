import { join } from 'node:path';
import { v4 as randomUUID } from 'uuid';
import { sql } from 'drizzle-orm';
import { inOrganizationWrite } from '../../../apps/api/src/database/client.ts';
import { toJsonValue, canonicalJson } from '@malm/contracts';
import { controllerActionClaimSchema, controllerExecutionActionSchema } from '@malm/eval-contracts';
import { previewAnalysis } from '../../../apps/api/src/evals/analysis/admission.ts';
import { selectAnalysisInventory } from '../../../apps/api/src/evals/analysis/selection.ts';
import { analysisFixture } from './analysis.fixture.ts';
import { enrollOrganization } from '../../support/organizations.fixture.ts';
import { admin, api, directory, objectStore, executionResources } from './service.fixture.ts';

export const seed = async (options: { ready?: boolean; actionRevision?: number } = {}) => {
  const fixture = await analysisFixture(join(directory, randomUUID()));
  const source = fixture.source,
    parent = source.manifest;
  const actionRevision = options.actionRevision ?? 1;
  await enrollOrganization(admin, fixture.org, 'Analysis fixture');
  await admin.execute(
    sql`INSERT INTO malm.evaluations(id,org_id,config,created_by_kind,created_by_id) VALUES(${fixture.evaluation},${fixture.org},${toJsonValue(source.config)}::jsonb,'api-key','fixture')`,
  );
  const work = {
    action: 'execute',
    action_revision: actionRevision,
    request_id: parent.request_id,
    request_hash: 'a'.repeat(64),
    state: 'finished',
    requested_by: { kind: 'api-key', id: 'fixture' },
    requested_at: new Date().toISOString(),
  };
  const controllerAction = options.ready
    ? controllerExecutionActionSchema.parse({
        protocol: 'controller_execution_action_v1',
        scope: {
          ...controllerActionClaimSchema.strip().parse(parent),
          action_revision: actionRevision,
        },
        phase: 'trials',
        state: 'finished',
        artifact_sha256: 'f'.repeat(64),
        resources: executionResources,
      })
    : null;
  // A ready source reads its live selection; only an unmaterialized execution keeps
  // selected slots that never started visible as `no_attempt` rows.
  await admin.execute(sql`INSERT INTO malm.executions(id,org_id,evaluation_id,config,inputs,selection,status,current_request_id,is_materialized,created_by_kind,created_by_id)
  VALUES(${fixture.execution},${fixture.org},${fixture.evaluation},${toJsonValue(source.config)}::jsonb,
    ${toJsonValue({ key: 'fixture/input', sha256: 'a'.repeat(64), bytes: 100, revision: 1 })}::jsonb,
    ${JSON.stringify({ manifest: null, trials: [fixture.input.trials[0]?.entry] })}::jsonb,
    ${options.ready ? 'preparing' : 'completed'},${parent.request_id},${!options.ready},'api-key','fixture')`);
  await admin.execute(sql`INSERT INTO malm.execution_requests(id,execution_id,org_id,kind,request,resources,request_sha256)
  VALUES(${parent.request_id},${fixture.execution},${fixture.org},'submit',${toJsonValue(work)}::jsonb,
    ${toJsonValue(executionResources)}::jsonb,${'a'.repeat(64)})`);
  await admin.execute(sql`INSERT INTO malm.execution_states(execution_id,org_id,action,result_head)
  VALUES(${fixture.execution},${fixture.org},${controllerAction ? toJsonValue(controllerAction) : null}::jsonb,
    ${toJsonValue({ manifest_sha256: source.checkpoint.sha256 })}::jsonb)`);
  const tenant = <T>(work: Parameters<typeof inOrganizationWrite<T>>[2]) =>
    inOrganizationWrite(
      api,
      { actor: { kind: 'api-key', id: 'fixture' }, org_id: fixture.org },
      work,
    );
  const store = objectStore(fixture);
  const selection = await selectAnalysisInventory(source, {
    store: store,
    bucket: 'fixture',
    signal: new AbortController().signal,
  });
  const preview = previewAnalysis(source, 0);
  const request = {
    request_id: randomUUID(),
    baseline_sha256: preview.baseline_sha256,
    settings_sha256: preview.settings_sha256,
    reviewer_index: 0,
    replaces_existing: false,
  };
  return { ...fixture, tenant, request, store, selection, preview };
};
export type Seeded = Awaited<ReturnType<typeof seed>>;
type AttemptFixture = {
  trial_id: string;
  attempt: number;
  status?: string;
  capture?: 'none' | 'applied' | 'verified';
  redaction_checked?: boolean;
  released?: boolean;
  retention_state?: string;
  scenario_index?: number;
  agent_index?: number;
  repetition?: number;
  request_id?: string;
  checkpoint_sha256?: string;
  task_may_have_started?: boolean;
};
/** Column values for the fields a test leaves out. */
const attemptDefaults = {
  status: 'completed',
  capture: 'applied',
  redaction_checked: true,
  released: false,
  scenario_index: 0,
  agent_index: 0,
  repetition: 1,
  task_may_have_started: true,
} as const;
export const insertAttempt = async (fixture: Seeded, input: AttemptFixture) => {
  const value = { ...attemptDefaults, request_id: fixture.source.manifest.request_id, ...input };
  const sha =
    value.checkpoint_sha256 ??
    canonicalJson(toJsonValue({ trial_id: value.trial_id, attempt: value.attempt })).hash;
  const capture =
    value.capture === 'none'
      ? null
      : {
          protocol: 'trial_capture_state_v1',
          state: value.capture,
          reserved_bytes: 0,
          reserved_operations: 0,
          manifest: {
            protocol: 'trial_capture_v1',
            schema_version: 1,
            trial_id: value.trial_id,
            attempt: value.attempt,
            redaction_checked: value.redaction_checked,
          },
          sha256: sha,
          completed: [],
          active: null,
          verified: { key: `fixture/${sha}`, bytes: 128, sha256: sha },
          release_receipt_pending: false,
        };
  const released = value.released;
  await admin.execute(sql`INSERT INTO malm.attempts(
    org_id,execution_id,trial_id,attempt,request_id,request_sha256,scenario_index,agent_index,repetition,
    status,may_have_started,controller_id,
    retention_state,checkpoint,capture,released_at)
    VALUES(${fixture.org},${fixture.execution},${value.trial_id},${value.attempt},
      ${value.request_id},${'a'.repeat(64)},
      ${value.scenario_index},${value.agent_index},${value.repetition},
      ${value.status},${value.task_may_have_started},
      ${fixture.controller},
      ${value.retention_state ?? (released ? 'released' : 'captured')},
      ${capture ? toJsonValue(capture.verified) : null}::jsonb,
      ${capture ? toJsonValue(capture) : null}::jsonb,
      CASE WHEN ${released}::boolean THEN clock_timestamp() ELSE NULL END)`);
  return sha;
};
