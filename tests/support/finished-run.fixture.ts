import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { Readable } from 'node:stream';
import { sql } from 'drizzle-orm';
import { canonicalJson, parseJson, sha256, toJsonValue } from '@malm/contracts';
import {
  controllerActionClaimSchema,
  controllerTrialCheckpointSchema,
  controllerExecutionActionSchema,
  hostedEvalConfigSchema,
  nativeCheckpointLimits,
  runRecordSchema,
  sealTrialSelection,
  trialRecordSchema,
  trialAt,
  trialSelectionSchema,
  trialSelectionBatch,
} from '@malm/eval-contracts';
import type { ObjectStore } from '@malm/object-storage';
import type { z } from 'zod';
import type { Database } from '../../apps/api/src/database/connection.ts';
import { executionResourcesFor } from '../../apps/api/src/evals/executions/admission.ts';
import {
  claimControllerReport,
  controllerReportKey,
} from '../../apps/api/src/evals/executions/controller/actions/report.ts';
import {
  commitControllerReport,
  readControllerReportSummary,
} from '../../apps/api/src/evals/executions/controller/actions/report-commit.ts';
import { grantControllerReportTransfer } from '../../apps/api/src/evals/executions/controller/actions/report-pages.ts';
import { capturePrefix } from '../../apps/api/src/evals/execution-workers/evidence/allocation.ts';
import {
  buildReportManifest,
  publishResultPages,
} from '../../apps/api/src/evals/executions/controller/report/main.ts';
import { controllerReportRequestedSchema } from '../../apps/api/src/evals/executions/controller/report/report.schema.ts';
import { trialCaptureKey } from '../../apps/api/src/evals/executions/controller/capture/verify.ts';
import {
  candidate,
  config as fixtureConfig,
} from '../../apps/evals/src/execution/rerun.fixture.ts';
import traceExample from '../../packages/eval-contracts/src/results/examples/evaluation-trace.json' with { type: 'json' };
import { renderControllerReport } from '../../apps/evals/src/results/html/render-controller-report.ts';
import { renderInteractiveControllerReport } from '../../apps/evals/src/results/interactive/interactive-report.ts';
import { enrollOrganization } from './organizations.fixture.ts';

const manifest = { key: 'inputs/manifest', sha256: 'a'.repeat(64), bytes: 100, revision: 1 };
const createdAt = '2026-11-01T00:00:00.000Z';
const noSignal = new AbortController().signal;

const asBytes = (value: unknown) => Buffer.from(`${JSON.stringify(value, null, 2)}\n`);

type Capture = { capture: unknown; retained: Record<string, Buffer> } | { noEvidence: unknown };

/** Lays the retained files out the way the controller stages them for the report child. */
const stageEvidence = async (directory: string, captures: Capture[]) => {
  for (const [ordinal, own] of captures.entries()) {
    const target = join(directory, 'evidence', String(ordinal));
    await mkdir(target, { recursive: true });
    if ('noEvidence' in own) {
      await writeFile(join(target, 'no-evidence.json'), JSON.stringify(own.noEvidence));
      continue;
    }
    for (const [path, bytes] of Object.entries(own.retained)) {
      await mkdir(dirname(join(target, path)), { recursive: true });
      await writeFile(join(target, path), bytes);
    }
    await writeFile(join(target, 'checkpoint.json'), JSON.stringify(own.capture));
  }
};

export interface FinishedExecutionInput {
  /** A superuser pool, used to seed what the product controller does not create. */
  admin: Database;
  /** A pool as the `malm_controller` role, used for the real report actions. */
  controller: Database;
  /** Object storage that accepts PUT and GET, such as `startFakeS3`. */
  store: ObjectStore;
  bucket: string;
  /** The tenant to create the run in; it is enrolled when missing. */
  orgId: string;
  /** Whether the trial captures passed redaction; defaults to true. */
  redactionChecked?: boolean;
  /** Whether the report step stored results and traces; defaults to true. */
  withResults?: boolean;
  /** This many of the last trials never started: no capture and no evidence. */
  neverStarted?: number;
  /** This many trials before those started and then lost their evidence. */
  evidenceLost?: number;
  /**
   * Stages the report child's evidence in place of the fixture's own copy, such as the real
   * `stageControllerReportEvidence`.
   */
  stage?: (input: {
    summary: z.infer<typeof controllerReportRequestedSchema>['summary'];
    directory: string;
  }) => Promise<void>;
  /** Settings over one repetition, which is two trials. */
  settings?: { repetitions: number };
  /** Replaces parts of the fixture's eval, such as its coding agents. */
  overrides?: { agents: unknown };
  /** Matrix ordinals of the trials the run selected; the whole matrix by default. */
  selected?: number[];
  /** Reviews to put on every trial in the stored results; the trials carry none by default. */
  reviews?: {
    expectation_id: string;
    grade: 'passed' | 'failed' | 'ungradable' | 'pending' | 'error';
    explanation: string;
  }[];
  /** Changes a stored result trial, for states the controller cannot be driven into here. */
  adjustTrial?: (trial: Record<string, unknown>, index: number) => Record<string, unknown>;
}

const selectionOf = (config: Parameters<typeof sealTrialSelection>[0], ordinals?: number[]) =>
  sealTrialSelection(
    config,
    ordinals?.map((ordinal) => trialAt('selection', config, ordinal).trial_id),
  );

const stageWith = (
  stage: FinishedExecutionInput['stage'],
  { summary, directory }: Parameters<NonNullable<FinishedExecutionInput['stage']>>[0],
  captures: Capture[],
) =>
  stage
    ? stage({ summary, directory: join(directory, 'evidence') })
    : stageEvidence(directory, captures);

type WithoutEvidence = { neverStarted?: number; evidenceLost?: number };

/** The trials that kept evidence come first, then the lost ones, then the never-started. */
const evidenceCounts = (
  selected: number,
  { neverStarted = 0, evidenceLost = 0 }: WithoutEvidence,
) => ({
  ran: selected - neverStarted - evidenceLost,
  lostUntil: selected - neverStarted,
});

/** The rendered trials as they are stored: with the asked reviews and changes. */
const storedTrials = (
  trials: object[],
  reviews: NonNullable<FinishedExecutionInput['reviews']>,
  adjust: NonNullable<FinishedExecutionInput['adjustTrial']> = (trial) => trial,
) =>
  trials.map((trial, index) =>
    adjust(
      {
        ...trial,
        reviews: reviews.map((review) => ({
          ...review,
          supporting_interaction: null,
          attribution: 'independent_judge',
          judgment: null,
        })),
      },
      index,
    ),
  );

/**
 * Creates one execution with its trials, then drives it through the real report step:
 * the controller claims the report, publishes the result pages, and commits a manifest built
 * by the report step's own `buildReportManifest` from the real summary. The HTML, results and
 * traces come from the report child's own render functions, run over the evidence the trials
 * retained.
 */
export const createFinishedExecution = async ({
  admin,
  controller,
  store,
  bucket,
  orgId,
  redactionChecked = true,
  withResults = true,
  reviews = [],
  settings,
  overrides,
  selected,
  stage,
  adjustTrial,
  ...rest
}: FinishedExecutionInput) => {
  const evaluationId = randomUUID();
  const executionId = randomUUID();
  const requestId = randomUUID();
  const controllerId = randomUUID();
  const config = hostedEvalConfigSchema.parse({
    ...fixtureConfig,
    evaluation_id: evaluationId,
    scenarios: fixtureConfig.scenarios.slice(0, 1),
    ...overrides,
    settings: { repetitions: 1, concurrency: 1, ...settings },
  });
  const selection = selectionOf(config, selected);
  const trials = trialSelectionBatch(executionId, config, {
    manifest: selection,
    offset: 0,
    limit: 64,
  });
  const resources = executionResourcesFor(config, selection.count);
  const scope = controllerActionClaimSchema.parse({
    org_id: orgId,
    evaluation_id: evaluationId,
    execution_id: executionId,
    request_id: requestId,
    controller_id: controllerId,
    action_revision: 1,
  });
  const work = {
    action: 'execute' as const,
    action_revision: 1,
    request_id: requestId,
    request_hash: canonicalJson(toJsonValue({ evaluation_id: evaluationId, request_id: requestId }))
      .hash,
    state: 'finished' as const,
    requested_by: { kind: 'api-key', id: 'key_test' },
    requested_at: createdAt,
  };

  // What the controller's earlier phases leave behind: a finished trials action and released attempts.
  await enrollOrganization(admin, orgId);
  await admin.execute(
    sql`INSERT INTO malm.evaluations(id,org_id,config,inputs,created_by_kind,created_by_id)
      VALUES (${evaluationId}::uuid,${orgId}::uuid,${JSON.stringify(config)}::jsonb,${JSON.stringify(manifest)}::jsonb,'api-key','key_test')`,
  );
  await admin.execute(sql`INSERT INTO malm.executions
      (id,org_id,evaluation_id,config,inputs,selection,status,current_request_id,materialized_count,
       is_materialized,created_by_kind,created_by_id,created_at,updated_at)
      VALUES (${executionId}::uuid,${orgId}::uuid,${evaluationId}::uuid,${JSON.stringify(config)}::jsonb,
        ${JSON.stringify(manifest)}::jsonb,
        ${JSON.stringify({
          manifest: toJsonValue(selection),
          trials: trials.map((trial) => trialSelectionSchema.strip().parse(trial)),
        })}::jsonb,
        'completed',${requestId}::uuid,${selection.count},true,'api-key','key_test',${createdAt},${createdAt})`);
  await admin.execute(sql`INSERT INTO malm.execution_requests
      (id,execution_id,org_id,kind,request,resources,request_sha256,created_at)
      VALUES (${requestId}::uuid,${executionId}::uuid,${orgId}::uuid,'submit',${JSON.stringify(work)}::jsonb,
        ${JSON.stringify(resources)}::jsonb,${work.request_hash},${createdAt})`);
  await admin.execute(sql`INSERT INTO malm.execution_states(execution_id,org_id,preparation,action)
      VALUES (${executionId}::uuid,${orgId}::uuid,${JSON.stringify(toJsonValue(candidate))}::jsonb,${JSON.stringify(
        controllerExecutionActionSchema.parse({
          protocol: 'controller_execution_action_v1',
          scope,
          phase: 'trials',
          state: 'finished',
          artifact_sha256: 'c'.repeat(64),
          resources,
        }),
      )}::jsonb)`);
  const prefix = capturePrefix({ org_id: orgId, evaluation_id: evaluationId, id: executionId });
  const putAt = async (key: string, bytes: Uint8Array) => {
    const staging = `${prefix}/staging/report/${requestId}/${sha256(bytes)}`;
    const verified = { bytes: bytes.length, sha256: sha256(bytes) };
    await store.writeStaging({ bucket, key: staging, ...verified }, Readable.from([bytes]));
    await store.seal({ bucket, key, ...verified }, staging);
  };
  /** An attempt row without a checkpoint, and what the report step stages for it. */
  const seedWithoutEvidence = async (
    {
      trial_id,
      coding_agent_index,
      repetition,
    }: Pick<(typeof trials)[number], 'trial_id' | 'coding_agent_index' | 'repetition'>,
    started: boolean,
  ): Promise<Capture> => {
    await admin.execute(sql`INSERT INTO malm.attempts
        (org_id,execution_id,trial_id,attempt,request_id,request_sha256,scenario_index,agent_index,
         repetition,status,may_have_started,controller_id,retention_state,released_at)
        VALUES (${orgId}::uuid,${executionId}::uuid,${trial_id},1,${requestId}::uuid,${work.request_hash},
          0,${coding_agent_index},${repetition},'failed',${started},${controllerId}::uuid,${started ? 'lost' : 'released'},now())`);
    return {
      noEvidence: {
        trial: {
          trial_id,
          execution_id: executionId,
          attempt: 1,
          scenario_id: config.scenarios[0]?.id,
          coding_agent_index,
          repetition,
          status: started ? 'failed' : 'not_started',
        },
        scenario: config.scenarios[0],
        agent: config.agents.trials[coding_agent_index],
      },
    };
  };
  const captures: Capture[] = [];
  const { ran, lostUntil } = evidenceCounts(trials.length, rest);
  for (const { trial_id, coding_agent_index, repetition } of trials.slice(0, ran)) {
    // The files the trial retained, as the controller captured them: the run record, the
    // trial record and its trace. The report step reads these back when it renders the results.
    const identity = trialSelectionSchema.omit({ attempt: true }).strip();
    const own = identity.parse(trials.find((trial) => trial.trial_id === trial_id));
    const retained = {
      'execution.json': asBytes(
        runRecordSchema.parse({
          schema_version: '0.2.0',
          execution_id: executionId,
          evaluation_id: evaluationId,
          status: 'completed',
          created_at: createdAt,
          finished_at: createdAt,
          config: { ...fixtureConfig, evaluation_id: evaluationId, settings: config.settings },
          grading_policy: 'independent-v1',
          candidate,
          trials: [own],
          selected_trial_ids: [trial_id],
          harbor_directory: '/harbor/run',
        }),
      ),
      [`trials/${trial_id}/attempts/1/trial.json`]: asBytes(
        trialRecordSchema.parse({
          ...own,
          execution_id: executionId,
          attempt: 1,
          status: 'completed',
        }),
      ),
      // The trace the trial retained from its agent run.
      [`results/revisions/1/traces/${trial_id}.json`]: asBytes({
        ...traceExample,
        evaluation_id: evaluationId,
        execution_id: executionId,
        trial_id,
        scenario_id: own.scenario_id,
      }),
    };
    // A started trial carries the sealed capture its controller verified.
    const valid = controllerTrialCheckpointSchema.parse({
      protocol: 'trial_capture_v1',
      schema_version: 1,
      org_id: orgId,
      evaluation_id: evaluationId,
      execution_id: executionId,
      trial_id,
      attempt: 1,
      request_id: requestId,
      controller_id: controllerId,
      action_revision: 1,
      sequence: 1,
      status: 'completed',
      config_sha256: canonicalJson(toJsonValue(config)).hash,
      input_sha256: manifest.sha256,
      preparation_sha256: canonicalJson(toJsonValue(candidate)).hash,
      release_hash: 'd'.repeat(64),
      redaction_checked: true,
      attempts: [
        {
          trial_id,
          attempt: 1,
          status: 'completed',
          record: `trials/${trial_id}/attempts/1/trial.json`,
          grade: null,
        },
      ],
      files: Object.entries(retained).map(([path, bytes]) => ({
        path,
        bytes: bytes.length,
        sha256: sha256(bytes),
      })),
    });
    const capture = valid;
    captures.push({ capture, retained });
    const sealed = canonicalJson(toJsonValue(capture));
    const verified = {
      key: trialCaptureKey(capture, sealed.hash),
      bytes: sealed.bytes.length,
      sha256: sealed.hash,
    };
    await putAt(verified.key, sealed.bytes);
    await Promise.all(
      Object.values(retained).map((bytes) => putAt(`${prefix}/objects/${sha256(bytes)}`, bytes)),
    );
    await admin.execute(sql`INSERT INTO malm.attempts
        (org_id,execution_id,trial_id,attempt,request_id,request_sha256,scenario_index,agent_index,
         repetition,status,may_have_started,controller_id,retention_state,checkpoint,capture,sandbox,released_at,facts)
        VALUES (${orgId}::uuid,${executionId}::uuid,${trial_id},1,${requestId}::uuid,${work.request_hash},
          0,${coding_agent_index},${repetition},${redactionChecked ? 'completed' : 'failed'},true,${controllerId}::uuid,${redactionChecked ? 'released' : 'lost'},
          ${redactionChecked ? JSON.stringify(verified) : null}::jsonb,
          ${JSON.stringify({
            protocol: 'trial_capture_state_v1',
            state: 'applied',
            reserved_bytes: 0,
            reserved_operations: 0,
            // A capture schema only accepts a cleaned capture; a lost one (evidence never
            // verified) is stored as the report reads it, so the run is not marked cleaned.
            manifest: { ...capture, redaction_checked: redactionChecked },
            sha256: sealed.hash,
            completed: [],
            active: null,
            verified,
            release_receipt_pending: false,
          })}::jsonb,
          ${JSON.stringify({ kind: 'fixture', id: trial_id, labels: {}, detail: null })}::jsonb,now(),
          ${JSON.stringify({
            input_tokens: null,
            cached_tokens: null,
            cache_write_tokens: null,
            output_tokens: null,
            turns: null,
            actions: null,
            duration_ms: 114_000,
            cost_usd: null,
            price: null,
          })}::jsonb)`);
  }

  captures.push(
    ...(await Promise.all(
      trials.slice(ran).map((trial, index) => seedWithoutEvidence(trial, ran + index < lostUntil)),
    )),
  );

  const trialIds = trials.map((trial) => trial.trial_id);
  const report = async () => {
    // The real report step, up to the point where only rendering is left.
    const action = await claimControllerReport(controller, scope, 'c'.repeat(64));
    await publishResultPages({
      config: { S3_BUCKET: bucket },
      pool: controller,
      store,
      action,
      signal: noSignal,
    });
    const request = controllerReportRequestedSchema.parse({
      scope,
      artifact_sha256: action.artifact_sha256,
      summary: await readControllerReportSummary(controller, scope),
    });

    // The rendered output, built by the same functions the sealed report child calls, from the
    // evidence the trials retained: the HTML summary, then results and traces for a run whose
    // captures passed redaction.
    const put = async <Path extends string>(path: Path, value: unknown) => {
      const bytes = asBytes(value);
      const file = { path, bytes: bytes.length, sha256: sha256(bytes) };
      await putAt(`${prefix}/objects/${file.sha256}`, bytes);
      return file;
    };
    const html = await renderControllerReport(request.summary);
    let results;
    let traces;
    // A lost trial leaves the run unchecked, yet the others' results are still stored.
    if (withResults && (request.summary.redaction_checked || rest.evidenceLost)) {
      const directory = await mkdtemp(join(tmpdir(), 'malm-finished-run-'));
      try {
        await stageWith(stage, { summary: request.summary, directory }, captures);
        const rendered = await renderInteractiveControllerReport(directory, request.summary);
        results = await put('results.json', {
          ...rendered.results,
          execution: {
            ...rendered.results.execution,
            trials: storedTrials(rendered.results.execution.trials, reviews, adjustTrial),
          },
        });
        traces = await Promise.all(rendered.traces.map(({ path, trace }) => put(path, trace)));
      } finally {
        await rm(directory, { recursive: true, force: true });
      }
    }
    const built = buildReportManifest(request, { html, results, traces });

    const body = canonicalJson(toJsonValue(built));
    const reference = {
      key: controllerReportKey(scope, body.hash, 'manifest'),
      sha256: body.hash,
      bytes: body.bytes.length,
    };
    await grantControllerReportTransfer(controller, scope, {
      reference,
      kind: 'manifest',
      nextOrdinal: 0,
      entries: 0,
    });
    await store.putJson(
      { bucket, key: reference.key },
      parseJson(Buffer.from(body.bytes).toString('utf8')),
      { maxBytes: nativeCheckpointLimits.metadata },
    );
    await commitControllerReport(controller, scope, { manifest: built, reference });
    return reference;
  };
  const manifestReference = await report();
  return {
    orgId,
    evaluationId,
    executionId,
    requestId,
    trialIds,
    prefix,
    manifest: manifestReference,
    /**
     * A regrade: reopens the finished report and commits a second one through the same real
     * report path, after the trials' retained records changed to a failed outcome, so the run's
     * `result_head` moves and its results differ.
     */
    regrade: async () => {
      for (const own of captures) {
        const retained = 'retained' in own ? own.retained : {};
        const path = Object.keys(retained).find((name) => name.endsWith('/trial.json'));
        const record = path && retained[path];
        if (path && record) {
          retained[path] = asBytes({
            ...trialRecordSchema.parse(JSON.parse(record.toString('utf8'))),
            status: 'failed',
            reason: 'Regraded as failed.',
          });
        }
      }
      await admin.execute(sql`UPDATE malm.execution_states SET action=jsonb_set(action,'{phase}','"trials"')
        WHERE execution_id=${executionId}::uuid`);
      await admin.execute(
        sql`UPDATE malm.executions SET status='completed' WHERE id=${executionId}::uuid`,
      );
      return report();
    },
  };
};
