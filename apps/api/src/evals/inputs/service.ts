import { and, eq, sql } from 'drizzle-orm';
import { ApiError } from '@malm/contracts';
import type { inputPlanRequestSchema, inputReferenceSchema } from '@malm/eval-contracts';
import { inputUploadPlanSchema } from '@malm/eval-contracts';
import { reserveTransfer } from './input-allocation.ts';
import type { planParamsSchema, uploadParamsSchema } from './inputs.schema.ts';
import { inputReferenceRowSchema } from './inputs.schema.ts';
import { evaluations, uploads } from '../database/tables/index.ts';
import { v4 as randomUUID } from 'uuid';
import type { Organization } from '@malm/contracts';
import type { Transaction } from '../../database/connection.ts';
import type { z } from 'zod';
import { evaluationRevisionConflict } from '../evaluation-errors.ts';

export const requireCompleteInputPlan = (plan: z.infer<typeof inputUploadPlanSchema>) => {
  if (plan.completed.length !== plan.files.length) {
    throw new ApiError({
      status: 409,
      code: 'EVALUATION_INPUTS_INCOMPLETE',
      message: 'Upload every declared file before completing inputs.',
    });
  }
  return plan;
};

export const markInputFileComplete = (
  plan: z.infer<typeof inputUploadPlanSchema>,
  index: number,
) =>
  plan.state === 'open' && plan.files[index]
    ? { ...plan, completed: [...new Set([...plan.completed, index])] }
    : plan;

/** A build upload is sealed for its run only and never becomes the evaluation's inputs. */
const publishInputs = async (
  client: Transaction,
  org: Organization,
  {
    params,
    plan,
    reference,
  }: {
    params: z.infer<typeof planParamsSchema>;
    plan: z.infer<typeof inputUploadPlanSchema>;
    reference: z.infer<typeof inputReferenceSchema>;
  },
) => {
  if (!plan.build) {
    await client
      .update(evaluations)
      .set({ inputs: reference })
      .where(and(eq(evaluations.org_id, org.id), eq(evaluations.id, params.evaluationId)));
  }
};

export const commitInputManifest = async (
  client: Transaction,
  org: Organization,
  context: {
    params: z.infer<typeof planParamsSchema>;
    plan: z.infer<typeof inputUploadPlanSchema>;
    reference: z.infer<typeof inputReferenceSchema>;
    transfer: string;
  },
) => {
  const { params, plan, reference } = context;
  const rows = await client
    .select({ revision: evaluations.revision })
    .from(evaluations)
    .where(and(eq(evaluations.org_id, org.id), eq(evaluations.id, params.evaluationId)))
    .for('update');
  const uploadRows = await client
    .select({ state: uploads.state, completed_at: uploads.completed_at })
    .from(uploads)
    .where(
      and(
        eq(uploads.org_id, org.id),
        eq(uploads.id, params.planId),
        eq(uploads.evaluation_id, params.evaluationId),
      ),
    )
    .for('update');
  const state = uploadRows[0]?.state;
  if (
    !rows[0] ||
    rows[0].revision !== plan.revision ||
    !state ||
    state.id !== params.planId ||
    !uploadRows[0] ||
    uploadRows[0].completed_at
  ) {
    throw evaluationRevisionConflict('Evaluation changed during verification.');
  }
  requireCompleteInputPlan(inputUploadPlanSchema.parse(state));
  await publishInputs(client, org, context);
  await client
    .update(uploads)
    .set({ state: { ...state, state: 'sealed' }, completed_at: new Date() })
    .where(and(eq(uploads.org_id, org.id), eq(uploads.id, params.planId)));
  return reference;
};

const reserveCompletedFile = async (
  client: Transaction,
  org: Organization,
  scope: {
    plan: z.infer<typeof inputUploadPlanSchema>;
    params: z.infer<typeof uploadParamsSchema>;
  },
) => {
  const { plan, params } = scope;
  if (!plan.completed.includes(params.index)) {
    await reserveTransfer(client, {
      orgId: org.id,
      uploadId: params.planId,
      bytes: plan.files[params.index]?.bytes ?? 0,
    });
  }
};

export const finishInputUpload = async (
  client: Transaction,
  org: Organization,
  context: { params: z.infer<typeof uploadParamsSchema>; transfer: string; complete: boolean },
) => {
  const { params, complete } = context;
  if (!complete) {
    return;
  }
  const rows = await client
    .select({ state: uploads.state })
    .from(uploads)
    .where(
      and(
        eq(uploads.org_id, org.id),
        eq(uploads.id, params.planId),
        eq(uploads.evaluation_id, params.evaluationId),
      ),
    )
    .for('update');
  const state = rows[0]?.state;
  if (state?.id === params.planId) {
    const plan = inputUploadPlanSchema.parse(state);
    const updated = markInputFileComplete(plan, params.index);
    if (updated === plan) {
      return;
    }
    await reserveCompletedFile(client, org, { plan, params });
    await client
      .update(uploads)
      .set({ state: updated })
      .where(and(eq(uploads.org_id, org.id), eq(uploads.id, params.planId)));
  }
};

const storedPlan = (state: unknown) => (state ? inputUploadPlanSchema.parse(state) : undefined);

const declaredUploadFile = (
  upload: Pick<typeof uploads.$inferSelect, 'state' | 'completed_at'> | undefined,
  params: z.infer<typeof uploadParamsSchema>,
) => {
  const plan = storedPlan(upload?.state);
  const entry = plan?.files[params.index];
  if (!upload || upload.completed_at || !plan || !entry || plan.id !== params.planId) {
    throw new ApiError({ status: 404, code: 'NOT_FOUND', message: 'Declared file not found.' });
  }
  return { plan, entry };
};

const requireOpenCurrentPlan = (plan: z.infer<typeof inputUploadPlanSchema>, revision?: number) => {
  if (
    plan.state !== 'open' ||
    Date.parse(plan.expires_at) <= Date.now() ||
    plan.revision !== revision
  ) {
    throw new ApiError({
      status: 409,
      code: 'EVALUATION_UPLOAD_CLOSED',
      message: 'Upload plan is closed or stale.',
    });
  }
};

export const reserveInputUpload = async (
  client: Transaction,
  org: Organization,
  context: { params: z.infer<typeof uploadParamsSchema>; transfer: string },
) => {
  const { params } = context;
  const rows = await client
    .select({ revision: evaluations.revision })
    .from(evaluations)
    .where(and(eq(evaluations.org_id, org.id), eq(evaluations.id, params.evaluationId)));
  if (!rows.length) {
    throw new ApiError({ status: 404, code: 'NOT_FOUND', message: 'Evaluation not found.' });
  }
  const uploadsRows = await client
    .select({ state: uploads.state, completed_at: uploads.completed_at })
    .from(uploads)
    .where(
      and(
        eq(uploads.org_id, org.id),
        eq(uploads.id, params.planId),
        eq(uploads.evaluation_id, params.evaluationId),
      ),
    )
    .for('update');
  const { plan, entry } = declaredUploadFile(uploadsRows[0], params);
  requireOpenCurrentPlan(plan, rows[0]?.revision);
  return entry;
};

/** Build uploads belong to single runs, so they neither wait for another plan nor block one. */
const blockingPlan = (
  open: { state: z.infer<typeof inputUploadPlanSchema> | null }[],
  build: true | undefined,
) =>
  build
    ? undefined
    : open.find(
        ({ state }) =>
          state?.state === 'open' && !state.build && Date.parse(state.expires_at) > Date.now(),
      );

export const createInputPlan = async (
  client: Transaction,
  org: Organization,
  context: { evaluationId: string; body: z.infer<typeof inputPlanRequestSchema> },
) => {
  const { evaluationId, body } = context;
  const current = await client
    .select({ revision: evaluations.revision })
    .from(evaluations)
    .where(and(eq(evaluations.org_id, org.id), eq(evaluations.id, evaluationId)))
    .for('update');
  if (!current.length) {
    throw new ApiError({ status: 404, code: 'NOT_FOUND', message: 'Evaluation not found.' });
  }
  if (current[0]?.revision !== body.expected_revision) {
    throw evaluationRevisionConflict();
  }
  const open = await client
    .select({ state: uploads.state })
    .from(uploads)
    .where(
      and(
        eq(uploads.org_id, org.id),
        eq(uploads.evaluation_id, evaluationId),
        sql`${uploads.completed_at} IS NULL`,
      ),
    )
    .for('update');
  const active = blockingPlan(open, body.build);
  if (active?.state) {
    throw new ApiError({
      status: 409,
      code: 'EVALUATION_UPLOAD_ACTIVE',
      message: 'Finish the current upload plan first.',
      details: { upload_id: active.state.id },
    });
  }
  const state = inputUploadPlanSchema.parse({
    id: randomUUID(),
    revision: body.expected_revision,
    expires_at: new Date(Date.now() + 3600000).toISOString(),
    state: 'open',
    files: body.files,
    completed: [],
    ...(body.build ? { build: true } : {}),
  });
  await client
    .insert(uploads)
    .values({ id: state.id, org_id: org.id, evaluation_id: evaluationId, state });
  return state;
};

/** One upload plan by its own id, with the evaluation it belongs to. */
export const readUploadPlan = async (client: Transaction, org: Organization, uploadId: string) => {
  const [row] = await client
    .select({ evaluation_id: uploads.evaluation_id, state: uploads.state })
    .from(uploads)
    .where(and(eq(uploads.org_id, org.id), eq(uploads.id, uploadId)));
  if (!row?.state) {
    throw new ApiError({ status: 404, code: 'NOT_FOUND', message: 'Upload plan not found.' });
  }
  return { evaluationId: row.evaluation_id, plan: inputUploadPlanSchema.parse(row.state) };
};

export const readCurrentInputs = async (
  client: Transaction,
  org: Organization,
  context: { evaluationId: string },
) => {
  const rows = await client
    .select({ revision: evaluations.revision, inputs: evaluations.inputs })
    .from(evaluations)
    .where(and(eq(evaluations.org_id, org.id), eq(evaluations.id, context.evaluationId)));
  if (!rows.length) {
    throw new ApiError({ status: 404, code: 'NOT_FOUND', message: 'Evaluation not found.' });
  }
  const row = inputReferenceRowSchema.parse(rows[0]);
  if (!row.inputs || row.inputs.revision !== row.revision) {
    throw new ApiError({ status: 404, code: 'NOT_FOUND', message: 'Current inputs not found.' });
  }
  return row.inputs;
};
