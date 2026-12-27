import { evaluations } from '../database/tables/evaluations.ts';
import { and, eq, sql } from 'drizzle-orm';
import { ApiError, canonicalJson, toJsonValue, type SandboxProvider } from '@malm/contracts';
import type { executionSubmissionSchema } from '@malm/eval-contracts';
import {
  inputManifestSchema,
  sealTrialSelection,
  trialSelectionBatch,
  executionResourcesSchema,
} from '@malm/eval-contracts';
import {
  executionResourcesFor,
  executionCredentialReadiness,
  requireDeclaredSource,
  requireSupportedProfile,
} from './admission.ts';
import type { ServedModels } from '../facts/live-prices.ts';
import { readInitialSubmissionReplay } from './history/replay.ts';
import { definitionRowSchema, inputVersionRowSchema } from './records.schema.ts';
import { applyExecutionBuild, readBuildUpload } from './execution-build.ts';
import { recordAdmittedExecution } from './records.ts';
import { v4 as randomUUID } from 'uuid';

import type { ObjectStore } from '@malm/object-storage';
import type { z } from 'zod';
import type { TenantTransaction } from '../database/client.ts';

type SubmissionBody = z.infer<typeof executionSubmissionSchema>;
type Definition = z.infer<typeof definitionRowSchema>;
type InputRef = NonNullable<Definition['input_manifest']>;

export type SubmissionRequest = {
  tenant: TenantTransaction;
  store: Pick<ObjectStore, 'verify' | 'readJson' | 'putJson'>;
  bucket: string;
  orgId: string;
  evaluationId: string;
  body: SubmissionBody;
  acceptedTrace?: string | undefined;
  refusedSandboxProviders: readonly SandboxProvider[];
  servedModels: () => Promise<ServedModels>;
};

const staleInputs = (message: string) =>
  new ApiError({ status: 409, code: 'EVALUATION_INPUTS_STALE', message });

const submissionHash = (body: SubmissionBody) =>
  canonicalJson(
    toJsonValue({
      ...body,
      ...(body.trials ? { trials: [...body.trials].sort() } : {}),
    }),
  ).hash;

const readDefinition = (tenant: TenantTransaction, evaluationId: string) =>
  tenant(async (client, org) => {
    const result = await client
      .select({
        config: evaluations.config,
        revision: evaluations.revision,
        input_manifest: evaluations.inputs,
      })
      .from(evaluations)
      .where(and(eq(evaluations.org_id, org.id), eq(evaluations.id, evaluationId)));
    if (!result.length) {
      throw new ApiError({ status: 404, code: 'NOT_FOUND', message: 'Evaluation not found.' });
    }
    return definitionRowSchema.parse(result[0]);
  });

const requireSealedInputs = (definition: Definition, body: SubmissionBody): InputRef => {
  const ref = definition.input_manifest;
  if (
    !ref ||
    ref.revision !== body.expected_revision ||
    definition.revision !== body.expected_revision ||
    ref.sha256 !== body.input_sha256
  ) {
    throw staleInputs('Seal the current evaluation inputs before submission.');
  }
  return ref;
};

const requireAdmissible = async (request: SubmissionRequest, definition: Definition) => {
  const { tenant, orgId, refusedSandboxProviders, servedModels } = request;
  requireSupportedProfile(definition.config);
  // Fetched before the transaction, so a slow list never holds row locks.
  const served = await servedModels();
  const { blockers } = await tenant((client) =>
    executionCredentialReadiness(client, definition.config, {
      sandbox: { orgId, refused: refusedSandboxProviders },
      served,
    }),
  );
  if (blockers[0]) {
    throw new ApiError({
      status: 409,
      code: blockers[0].code,
      message: blockers[0].message,
      hint: blockers[0].hint,
    });
  }
};

const requireVerifiedManifest = async (request: SubmissionRequest, ref: InputRef) => {
  const { store, bucket, orgId, evaluationId, body } = request;
  await store.verify({ bucket, ...ref });
  const manifest = await store.readJson({ bucket, key: ref.key }, inputManifestSchema);
  if (
    manifest.org_id !== orgId ||
    manifest.evaluation_id !== evaluationId ||
    manifest.revision !== body.expected_revision
  ) {
    throw staleInputs('Input manifest does not match the evaluation.');
  }
  return manifest;
};

type Manifest = z.infer<typeof inputManifestSchema>;

/** A run with an uploaded build freezes its own manifest: the saved files plus that package. */
const runInputs = async (
  { store, bucket, orgId, evaluationId }: SubmissionRequest,
  { manifest, ref }: { manifest: Manifest; ref: InputRef },
  uploaded: Manifest['files'][number] | undefined,
): Promise<InputRef> => {
  if (!uploaded) {
    return ref;
  }
  const id = randomUUID();
  const object = await store.putJson(
    { bucket, key: `orgs/${orgId}/evaluations/${evaluationId}/inputs/${id}/manifest.json` },
    toJsonValue({ ...manifest, upload_id: id }),
    { maxBytes: 262144 },
  );
  return { key: object.key, sha256: object.sha256, bytes: object.bytes, revision: ref.revision };
};

/** The uploaded package replaces the saved package file of the same name, never another input. */
const withUploaded = (
  manifest: Manifest,
  uploaded: Manifest['files'][number] | undefined,
  { source }: Definition['config'],
) => {
  if (!uploaded) {
    return manifest;
  }
  const others = manifest.files.filter((file) => file.path !== uploaded.path);
  const replaces = source?.kind === 'package' && source.path === uploaded.path;
  if (others.length !== manifest.files.length && !replaces) {
    throw new ApiError({
      status: 400,
      code: 'EXECUTION_BUILD_INVALID',
      message: `The evaluation already has another input named ${uploaded.path}.`,
      hint: 'Remove or rename that input with malm eval setup, then run again.',
    });
  }
  return { ...manifest, files: [...others, uploaded] };
};

const selectTrials = (
  id: string,
  config: Definition['config'],
  requested: SubmissionBody['trials'],
) => {
  let selection: ReturnType<typeof sealTrialSelection>;
  try {
    selection = sealTrialSelection(config, requested);
  } catch {
    throw new ApiError({
      status: 400,
      code: 'EXECUTION_SELECTION_INVALID',
      message: 'Select unique trials from the saved evaluation within its metadata allowance.',
    });
  }
  const trials =
    selection.count > 64
      ? []
      : trialSelectionBatch(id, config, { manifest: selection, offset: 0, limit: 64 }).map(
          ({ trial_id, scenario_id, coding_agent_index, repetition, attempt }) => ({
            trial_id,
            scenario_id,
            coding_agent_index,
            repetition,
            attempt,
          }),
        );
  return { selection, trials };
};

type Admission = {
  id: string;
  hash: string;
  definition: Definition;
  /** The saved inputs the request named, and the inputs this run freezes. */
  ref: InputRef;
  inputs: InputRef;
  selection: ReturnType<typeof sealTrialSelection>;
  trials: ReturnType<typeof selectTrials>['trials'];
};

/** The `git` column: NULL when the run was started for no commit or branch. */
const storedGit = ({ commit, branch }: SubmissionBody) =>
  commit || branch ? JSON.stringify({ commit, branch }) : null;

const insertAdmission = (request: SubmissionRequest, admission: Admission) => {
  const { tenant, evaluationId, body, acceptedTrace, refusedSandboxProviders } = request;
  const { id, hash, definition, ref, inputs, selection, trials } = admission;
  return tenant(async (client, org, actor) => {
    const result = await client
      .select({ revision: evaluations.revision, input_manifest: evaluations.inputs })
      .from(evaluations)
      .where(and(eq(evaluations.org_id, org.id), eq(evaluations.id, evaluationId)))
      .for('update');
    // The evaluation lock serializes same-evaluation submissions, so a concurrent
    // request that won the race is visible here before this transaction inserts.
    const existing = await readInitialSubmissionReplay(client, {
      orgId: org.id,
      requestId: body.request_id,
      requestHash: hash,
    });
    if (existing) {
      return existing;
    }
    const version = inputVersionRowSchema.parse(result[0]);
    if (
      version.revision !== body.expected_revision ||
      version.input_manifest?.sha256 !== ref.sha256
    ) {
      throw staleInputs('Evaluation changed during verification.');
    }
    const { blockers: changedCredentials } = await executionCredentialReadiness(
      client,
      definition.config,
      { sandbox: { orgId: org.id, refused: refusedSandboxProviders } },
    );
    if (changedCredentials[0]) {
      throw new ApiError({
        status: 409,
        code: changedCredentials[0].code,
        message: changedCredentials[0].message,
        hint: changedCredentials[0].hint,
      });
    }
    const resources = executionResourcesSchema.parse(
      executionResourcesFor(definition.config, selection.count),
    );
    const work = {
      request_id: body.request_id,
      request_hash: hash,
      action: 'execute',
      action_revision: 1,
      state: 'queued',
      requested_by: actor,
      requested_at: new Date().toISOString(),
      ...(acceptedTrace ? { traceparent: acceptedTrace } : {}),
    };
    const storedSelection = { manifest: selection, trials };
    // One row per thing: the execution, its accepted request, and its controller state.
    await client.execute(sql`INSERT INTO malm.executions
      (id, org_id, evaluation_id, config, inputs, selection, status,
       current_request_id, created_by_kind, created_by_id, is_materialized, materialized_count, git)
      VALUES (${id}::uuid, ${org.id}::uuid, ${evaluationId}::uuid,
        ${JSON.stringify(definition.config)}::jsonb, ${JSON.stringify(inputs)}::jsonb,
        ${JSON.stringify(storedSelection)}::jsonb, 'queued',
        ${body.request_id}::uuid, ${actor.kind}, ${actor.id}, false, 0, ${storedGit(body)}::jsonb)`);
    await client.execute(sql`INSERT INTO malm.execution_requests
      (id, execution_id, org_id, kind, request, resources, request_sha256)
      VALUES (${body.request_id}::uuid, ${id}::uuid, ${org.id}::uuid, 'submit',
        ${JSON.stringify(work)}::jsonb, ${JSON.stringify(resources)}::jsonb, ${hash})`);
    return recordAdmittedExecution(client, {
      org_id: org.id,
      evaluation_id: evaluationId,
      execution_id: id,
    });
  });
};

/** Accept once in SQL before the transport sends a best-effort queue notice. */
export const submitExecution = async (request: SubmissionRequest) => {
  const { tenant, evaluationId, body } = request;
  const hash = submissionHash(body);
  const previous = await tenant((client, org) =>
    readInitialSubmissionReplay(client, {
      orgId: org.id,
      requestId: body.request_id,
      requestHash: hash,
    }),
  );
  if (previous) {
    return previous;
  }
  const saved = await readDefinition(tenant, evaluationId);
  const ref = requireSealedInputs(saved, body);
  const uploaded = await tenant((client, org) =>
    readBuildUpload(client, { orgId: org.id, evaluationId }, body.build),
  );
  // Every check below and the run itself see the build given for this run only.
  const definition = { ...saved, config: applyExecutionBuild(saved.config, body.build, uploaded) };
  await requireAdmissible(request, definition);
  const manifest = withUploaded(
    await requireVerifiedManifest(request, ref),
    uploaded,
    saved.config,
  );
  requireDeclaredSource(definition.config, manifest);
  const id = randomUUID();
  const { selection, trials } = selectTrials(id, definition.config, body.trials);
  return insertAdmission(request, {
    id,
    hash,
    definition,
    ref,
    inputs: await runInputs(request, { manifest, ref }, uploaded),
    selection,
    trials,
  });
};
