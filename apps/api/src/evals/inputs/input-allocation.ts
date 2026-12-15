import { and, eq, sql } from 'drizzle-orm';
import type { Transaction } from '../../database/connection.ts';
import { uploads } from '../database/tables/uploads.ts';
import { inputUploadPlanSchema } from '@malm/eval-contracts';

export const reserveTransfer = async (
  client: Transaction,
  reservation: { orgId: string; uploadId: string; bytes: number; operations?: number },
) => {
  const { orgId, uploadId, bytes, operations = 2 } = reservation;
  const rows = await client
    .select({ state: uploads.state, completed_at: uploads.completed_at })
    .from(uploads)
    .where(and(eq(uploads.org_id, orgId), eq(uploads.id, uploadId)))
    .for('update');
  const row = rows[0];
  if (!row || row.completed_at || !row.state) {
    return;
  }
  inputUploadPlanSchema.parse(row.state);
  await client
    .update(uploads)
    .set({
      bytes: sql`${uploads.bytes} + ${bytes}`,
      operations: sql`${uploads.operations} + ${operations}`,
    })
    .where(and(eq(uploads.org_id, orgId), eq(uploads.id, uploadId)));
};
