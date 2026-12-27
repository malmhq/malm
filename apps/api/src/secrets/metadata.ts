import { secretMetadataSchema } from '@malm/contracts';
import type { secrets } from '../evals/database/tables/secrets.ts';

/** The public API names check statuses with underscores; the table stores them kebab-cased. */
const publicCheckStatus: Record<
  string,
  'not_checked' | 'authorized' | 'reconnect_required' | 'unavailable'
> = {
  'not-checked': 'not_checked',
  authorized: 'authorized',
  'reconnect-required': 'reconnect_required',
  unavailable: 'unavailable',
};

export const secretMetadata = (row: typeof secrets.$inferSelect) =>
  secretMetadataSchema.parse({
    id: row.id,
    org_id: row.org_id,
    name: row.name,
    use: row.use,
    auth: row.auth,
    destinations: row.destinations,
    revision: row.revision,
    status: row.status === 'active' ? 'active' : 'disabled',
    check_status: publicCheckStatus[row.check_status] ?? 'not_checked',
    checked_at: row.checked_at?.toISOString() ?? null,
    updated_at: row.updated_at.toISOString(),
    ...(row.expires_at && { expires_at: row.expires_at.toISOString() }),
    ...(row.plan_type && { plan_type: row.plan_type }),
    ...(row.sign_in_required_at && {
      sign_in_required_since: row.sign_in_required_at.toISOString(),
    }),
  });
