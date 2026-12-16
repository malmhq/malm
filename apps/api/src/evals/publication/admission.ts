import { and, DrizzleQueryError, eq, sql } from 'drizzle-orm';
import {
  controllerExecutionResultHeadSchema,
  publicationStateSchema,
  type publishDefinitionSchema,
  type publishReportSchema,
} from '@malm/eval-contracts';
import { ApiError, canonicalJson, toJsonValue } from '@malm/contracts';
import { definitionSourceSchema, uniqueViolationSchema } from './publication.schema.ts';
import type { z } from 'zod';

import type { Actor, Organization } from '@malm/contracts';
import type { Transaction } from '../../database/connection.ts';
import { evaluations } from '../database/tables/evaluations.ts';
import { publications } from '../database/tables/publications.ts';
import { trialCheckpointUnavailable } from '../trial-checkpoint-errors.ts';

type Approval = z.infer<typeof publishDefinitionSchema> | z.infer<typeof publishReportSchema>;
type PublicationRow = typeof publications.$inferSelect;

const readExecutionResultHead = async (
  client: Transaction,
  scope: { orgId: string; evaluationId: string; executionId: string },
) => {
  const { orgId, evaluationId, executionId } = scope;
  const result = await client.execute(
    sql`SELECT s.result_head FROM malm.executions e JOIN malm.execution_states s ON s.org_id=e.org_id AND s.execution_id=e.id WHERE e.org_id=${orgId}::uuid AND e.evaluation_id=${evaluationId}::uuid AND e.id=${executionId}::uuid`,
  );
  if (!result.rows.length) {
    throw new ApiError({ status: 404, code: 'NOT_FOUND', message: 'Execution not found.' });
  }
  const parsed = controllerExecutionResultHeadSchema.safeParse(result.rows[0]?.['result_head']);
  if (!parsed.success) {
    throw trialCheckpointUnavailable('Verified execution evidence is unavailable.');
  }
  const head = parsed.data;
  const prefix = `orgs/${orgId}/evaluations/${evaluationId}/executions/${executionId}`;
  if (head.execution_id !== executionId || !head.checkpoint.key.startsWith(`${prefix}/`)) {
    throw trialCheckpointUnavailable('Verified execution evidence is unavailable.');
  }
  return { head, ref: head.checkpoint };
};

const subject = (definition: boolean, id: string) => ({
  subject_kind: definition ? ('evaluation' as const) : ('execution' as const),
  subject_id: id,
});

const readPublication = async (
  client: Transaction,
  target: { orgId: string; definition: boolean; id: string },
) => {
  const query = client
    .select()
    .from(publications)
    .where(
      and(
        eq(publications.org_id, target.orgId),
        eq(publications.subject_kind, target.definition ? 'evaluation' : 'execution'),
        eq(publications.subject_id, target.id),
      ),
    )
    .for('update');
  return (await query)[0];
};

const assertSameApproval = (state: PublicationRow['state'], approval: Approval) => {
  if (
    !state.approval ||
    canonicalJson(toJsonValue(state.approval)).hash !== canonicalJson(toJsonValue(approval)).hash
  ) {
    throw new ApiError({
      status: 409,
      code: 'PUBLICATION_APPROVAL_CONFLICT',
      message: 'Publication request has changed or was withdrawn.',
    });
  }
};

const assertSlugRetained = (row: PublicationRow | undefined, approval: Approval) => {
  if (row?.slug && row.slug !== approval.public_slug) {
    throw new ApiError({
      status: 409,
      code: 'PUBLICATION_SLUG_IMMUTABLE',
      message: 'The existing share slug must be retained.',
    });
  }
};

/** Returns the stored state when this exact request was already admitted. */
const admittedState = (row: PublicationRow | undefined, approval: Approval) => {
  assertSlugRetained(row, approval);
  if (row?.state.request_id === approval.request_id) {
    assertSameApproval(row.state, approval);
    return row.state;
  }
  if ((row?.state.request_id ?? null) !== approval.expected_publication_request_id) {
    throw new ApiError({
      status: 409,
      code: 'PUBLICATION_SUPERSEDED',
      message: 'Read the current publication before approving another revision.',
    });
  }
  return null;
};

const checkDefinitionSource = async (
  client: Transaction,
  source: { orgId: string; id: string; approval: z.infer<typeof publishDefinitionSchema> },
) => {
  const { orgId, id, approval } = source;
  const current = definitionSourceSchema.parse(
    (
      await client
        .select({ config: evaluations.config, revision: evaluations.revision })
        .from(evaluations)
        .where(and(eq(evaluations.org_id, orgId), eq(evaluations.id, id)))
    )[0],
  );
  if (
    current.revision !== approval.revision ||
    canonicalJson(current.config).hash !== approval.source_sha256
  ) {
    throw new ApiError({
      status: 409,
      code: 'EVALUATION_REVISION_CONFLICT',
      message: 'Evaluation revision has changed.',
    });
  }
};

/** Verify the approved source is still current; reports pin the execution checkpoint. */
const resolveSource = async (
  client: Transaction,
  source: { orgId: string; p: { id: string; evaluationId: string }; approval: Approval },
) => {
  const { orgId, p, approval } = source;
  if ('revision' in approval) {
    await checkDefinitionSource(client, { orgId, id: p.id, approval });
    return null;
  }
  const current = await readExecutionResultHead(client, {
    orgId,
    evaluationId: p.evaluationId,
    executionId: p.id,
  });
  if (current.head.manifest_sha256 !== approval.source_sha256) {
    throw new ApiError({
      status: 409,
      code: 'EVALUATION_REVISION_CONFLICT',
      message: 'Execution evidence has changed.',
    });
  }
  return current.ref;
};

const insertPublication = async (client: Transaction, values: typeof publications.$inferInsert) => {
  try {
    await client.insert(publications).values(values);
  } catch (error) {
    // Drizzle wraps the driver error; the Postgres code lives on its cause.
    const databaseError = error instanceof DrizzleQueryError ? error.cause : error;
    if (uniqueViolationSchema.safeParse(databaseError).success) {
      throw new ApiError({
        status: 409,
        code: 'PUBLICATION_SLUG_IMMUTABLE',
        message: 'That publication slug is already in use.',
      });
    }
    throw error;
  }
};

export const admitPublication = async (
  client: Transaction,
  org: Organization,
  context: {
    actor: Actor;
    definition: boolean;
    p: { id: string; evaluationId: string };
    approval: Approval;
    traceparent?: string;
  },
) => {
  const { actor, definition, p, approval } = context;
  const row = await readPublication(client, { orgId: org.id, definition, id: p.id });
  const replay = admittedState(row, approval);
  if (replay) {
    return replay;
  }
  const source = await resolveSource(client, { orgId: org.id, p, approval });
  const state = publicationStateSchema.parse({
    request_id: approval.request_id,
    phase: 'pending',
    ...(context.traceparent ? { traceparent: context.traceparent } : {}),
    approval,
    approved: row?.state.approved ?? null,
    source,
    published_by: actor,
    requested_at: new Date().toISOString(),
    published_at: row?.state.published_at ?? null,
  });
  if (row) {
    await client
      .update(publications)
      .set({
        state,
        withdrawn_at: null,
        published_by_kind: actor.kind,
        published_by_id: actor.id,
      })
      .where(eq(publications.id, row.id));
  } else {
    await insertPublication(client, {
      org_id: org.id,
      ...subject(definition, p.id),
      visibility: 'private',
      slug: approval.public_slug,
      state,
      published_by_kind: actor.kind,
      published_by_id: actor.id,
    });
  }
  return state;
};
