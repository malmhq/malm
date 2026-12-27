import { sql } from 'drizzle-orm';
import type { PlanAuth } from '@malm/eval-contracts';
import type { Database } from '../../apps/api/src/database/connection.ts';

/** A saved plan login whose value no test reads, older than any run that takes it. */
export const savePlanLogin = (admin: Database, orgId: string, plan: PlanAuth) =>
  admin.execute(sql`INSERT INTO malm.secrets
    (org_id,name,use,kind,auth,destinations,encrypted_token,key_id,updated_at)
    VALUES (${orgId}::uuid,${plan},'plan','static','{"type":"static"}','[]','unread','test',
      now() - interval '1 hour')`);

export const planLoginNeedsSignIn = async (admin: Database, orgId: string) =>
  (
    await admin.execute(sql`SELECT sign_in_required_at IS NOT NULL AS needs FROM malm.secrets
      WHERE org_id=${orgId}::uuid AND use='plan'`)
  ).rows[0]?.['needs'];
