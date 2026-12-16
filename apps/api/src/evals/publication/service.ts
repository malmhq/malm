import { and, desc, eq, lt } from 'drizzle-orm';
import {
  publicationListSchema,
  publicationResourceSchema,
  publicationStateSchema,
} from '@malm/eval-contracts';
import { ApiError } from '@malm/contracts';
import { v7 as randomUUID } from 'uuid';

import type { Actor, Organization } from '@malm/contracts';
import type { Transaction } from '../../database/connection.ts';
import { publications } from '../database/tables/publications.ts';

const notFound = () =>
  new ApiError({ status: 404, code: 'NOT_FOUND', message: 'Publication resource not found.' });

export const finishWithdrawal = async (
  client: Transaction,
  org: Organization,
  context: { publicationId: string; requestId: string },
) => {
  const { publicationId, requestId } = context;
  const row = (
    await client
      .select()
      .from(publications)
      .where(and(eq(publications.org_id, org.id), eq(publications.id, publicationId)))
      .for('update')
  )[0];
  if (!row || row.state.request_id !== requestId || row.state.phase !== 'purge_pending') {
    return;
  }
  await client
    .update(publications)
    .set({ state: { ...row.state, phase: 'withdrawn' }, withdrawn_at: new Date() })
    .where(eq(publications.id, row.id));
};

type PublicationRow = typeof publications.$inferSelect;

const publicationResource = (row: PublicationRow) =>
  publicationResourceSchema.parse({
    id: row.id,
    org_id: row.org_id,
    subject_kind: row.subject_kind,
    subject_id: row.subject_id,
    visibility: row.visibility,
    slug: row.slug,
    state: row.state,
    published_by: { kind: row.published_by_kind, id: row.published_by_id },
    published_at: row.published_at?.toISOString() ?? null,
    withdrawn_at: row.withdrawn_at?.toISOString() ?? null,
  });

/** The organization's publications, newest first: `{ items, next_cursor }`. */
export const listPublications = async (
  client: Transaction,
  org: Organization,
  query: { limit: number; cursor?: string },
) => {
  const rows = await client
    .select()
    .from(publications)
    .where(
      query.cursor
        ? and(eq(publications.org_id, org.id), lt(publications.id, query.cursor))
        : eq(publications.org_id, org.id),
    )
    .orderBy(desc(publications.id))
    .limit(query.limit + 1);
  const page = rows.slice(0, query.limit);
  return publicationListSchema.parse({
    items: page.map(publicationResource),
    next_cursor: rows.length > query.limit ? (page.at(-1)?.id ?? null) : null,
  });
};

export const readPublicationById = async (
  client: Transaction,
  org: Organization,
  publicationId: string,
) => {
  const row = (
    await client
      .select()
      .from(publications)
      .where(and(eq(publications.org_id, org.id), eq(publications.id, publicationId)))
  )[0];
  if (!row) {
    throw notFound();
  }
  return publicationResource(row);
};

export const readPublicationRowById = async (
  client: Transaction,
  org: Organization,
  publicationId: string,
) => {
  const row = (
    await client
      .select()
      .from(publications)
      .where(and(eq(publications.org_id, org.id), eq(publications.id, publicationId)))
      .for('update')
  )[0];
  if (!row) {
    throw notFound();
  }
  return row;
};

/** Withdraw one publication row; the caller resolves the public purge path from its slug. */
export const withdrawPublicationById = async (
  client: Transaction,
  org: Organization,
  context: { actor: Actor; publicationId: string; traceparent?: string | undefined },
) => {
  const { actor, publicationId, traceparent } = context;
  const row = await readPublicationRowById(client, org, publicationId);
  if (row.state.phase === 'withdrawn') {
    return publicationResource(row);
  }
  const state = publicationStateSchema.parse({
    ...row.state,
    request_id: randomUUID(),
    phase: 'purge_pending',
    ...(traceparent ? { traceparent } : {}),
    approval: null,
    approved: row.state.approved,
    source: null,
    published_by: actor,
    requested_at: new Date().toISOString(),
    published_at: row.state.published_at,
  });
  await client
    .update(publications)
    .set({ visibility: 'private', state, withdrawn_at: new Date() })
    .where(eq(publications.id, row.id));
  return publicationResource({ ...row, visibility: 'private', state, withdrawn_at: new Date() });
};
