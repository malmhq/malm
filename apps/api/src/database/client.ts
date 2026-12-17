import { sql } from 'drizzle-orm';
import { assertRestrictedRole, type Database, type Transaction } from './connection.ts';
import type { ActorPrincipal } from '@malm/contracts';
import { ApiError, InvariantError, organizationSchema } from '@malm/contracts';
import { runtimeRoleSchema } from '../config.schema.ts';

export { openDatabase } from './connection.ts';
const runtimeRoles =
  "('malm_api','malm_controller','malm_gateway','malm_operator','malm_auth','malm_discovery')";
export const checkRuntimeRole = async (pool: Database) => {
  await assertRestrictedRole(pool, 'malm_api');
  const result = await pool.execute(
    // Every malm table must be protected so a new table cannot silently ship unprotected.
    // Built-in identity has no RLS: its isolation is the grant boundary, so
    // anything but malm_auth (or an object's owner) holding privileges in `auth`,
    // membership in malm_auth, the global read/write roles, or any superuser role
    // is a widened boundary. The owner of schema `auth` (the migrator, superuser or
    // not) may own auth objects and belong to malm_auth, but only while it is no Malm
    // runtime role and none is a direct or indirect member of it; any other object
    // owner must be a superuser. A superuser owner's members are already reported as
    // members of a superuser role. On managed PostgreSQL the provider's own role holds
    // the global read/write roles and the non-superuser owner belongs to it: that
    // membership is allowed only for a role the non-superuser owner is a member of (or
    // is) while no Malm runtime role is a member of it and every other non-superuser member,
    // at any depth, is one the owner is a member of. NULL ACLs use acldefault so
    // defaults count too.
    sql`WITH ao AS (SELECT o.oid, o.rolsuper, NOT EXISTS (SELECT 1 FROM pg_roles r WHERE r.rolname IN ${sql.raw(runtimeRoles)} AND pg_has_role(r.oid, o.oid, 'MEMBER')) AS trusted FROM pg_namespace n JOIN pg_roles o ON o.oid = n.nspowner WHERE n.nspname='auth')
    SELECT NOT EXISTS (SELECT 1 FROM pg_class WHERE relowner = pg_roles.oid AND relnamespace = 'malm'::regnamespace) AS owns_no_tables, ARRAY(SELECT c.relname::text FROM pg_class c WHERE c.relnamespace='malm'::regnamespace AND c.relkind IN ('r','p') AND NOT (c.relrowsecurity AND c.relforcerowsecurity) ORDER BY c.relname) AS unprotected_tables, (SELECT count(*)::int FROM pg_class c WHERE c.relnamespace='malm'::regnamespace AND c.relkind IN ('r','p')) AS malm_tables, ARRAY(SELECT DISTINCT offender FROM (
      SELECT CASE WHEN g.grantee = 0 THEN 'PUBLIC' ELSE pg_get_userbyid(g.grantee) END || ': ' || g.privilege_type || ' on auth' AS offender
      FROM pg_namespace n CROSS JOIN LATERAL aclexplode(coalesce(n.nspacl, acldefault('n', n.nspowner))) g
      WHERE n.nspname='auth' AND g.grantee <> n.nspowner AND g.grantee NOT IN (SELECT oid FROM pg_roles WHERE rolname='malm_auth')
      UNION ALL
      SELECT CASE WHEN g.grantee = 0 THEN 'PUBLIC' ELSE pg_get_userbyid(g.grantee) END || ': ' || g.privilege_type || ' on auth.' || c.relname AS offender
      FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace CROSS JOIN LATERAL aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) g
      WHERE n.nspname='auth' AND g.grantee <> c.relowner AND g.grantee NOT IN (SELECT oid FROM pg_roles WHERE rolname='malm_auth')
      UNION ALL
      SELECT CASE WHEN g.grantee = 0 THEN 'PUBLIC' ELSE pg_get_userbyid(g.grantee) END || ': ' || g.privilege_type || ' on auth.' || c.relname || '.' || a.attname AS offender
      FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid JOIN pg_namespace n ON n.oid=c.relnamespace CROSS JOIN LATERAL aclexplode(a.attacl) g
      WHERE n.nspname='auth' AND a.attacl IS NOT NULL AND a.attnum > 0 AND NOT a.attisdropped AND g.grantee <> c.relowner AND g.grantee NOT IN (SELECT oid FROM pg_roles WHERE rolname='malm_auth')
      UNION ALL
      SELECT CASE WHEN g.grantee = 0 THEN 'PUBLIC' ELSE pg_get_userbyid(g.grantee) END || ': ' || g.privilege_type || ' on auth.' || p.proname || '(...)' AS offender
      FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace CROSS JOIN LATERAL aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) g
      WHERE n.nspname='auth' AND g.grantee <> p.proowner AND g.grantee NOT IN (SELECT oid FROM pg_roles WHERE rolname='malm_auth')
      UNION ALL
      SELECT pg_get_userbyid(m.member) || ': member of ' || pg_get_userbyid(m.roleid) AS offender
      FROM pg_auth_members m
      WHERE m.roleid IN (SELECT oid FROM pg_roles WHERE rolname IN ('malm_auth','pg_read_all_data','pg_write_all_data') OR rolsuper)
        AND NOT (m.roleid = (SELECT oid FROM pg_roles WHERE rolname='malm_auth') AND m.member IN (SELECT oid FROM ao WHERE trusted))
        AND NOT (m.roleid IN (SELECT oid FROM pg_roles WHERE rolname IN ('pg_read_all_data','pg_write_all_data'))
          AND EXISTS (SELECT 1 FROM ao WHERE ao.trusted AND NOT ao.rolsuper AND pg_has_role(ao.oid, m.member, 'MEMBER'))
          AND NOT EXISTS (SELECT 1 FROM pg_roles r WHERE r.rolname IN ${sql.raw(runtimeRoles)} AND pg_has_role(r.oid, m.member, 'MEMBER'))
          AND NOT EXISTS (SELECT 1 FROM pg_roles x, ao WHERE NOT x.rolsuper AND pg_has_role(x.oid, m.member, 'MEMBER') AND NOT pg_has_role(ao.oid, x.oid, 'MEMBER')))
      UNION ALL
      SELECT pg_get_userbyid(ao.oid) || ': owns auth but is or contains a Malm runtime role' AS offender
      FROM ao WHERE NOT ao.trusted AND NOT ao.rolsuper
      UNION ALL
      SELECT pg_get_userbyid(c.relowner) || ': owns auth.' || c.relname AS offender
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace JOIN pg_roles o ON o.oid = c.relowner
      WHERE n.nspname='auth' AND NOT o.rolsuper AND o.oid <> (SELECT oid FROM ao)
      UNION ALL
      SELECT pg_get_userbyid(p.proowner) || ': owns auth.' || p.proname || '(...)' AS offender
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace JOIN pg_roles o ON o.oid = p.proowner
      WHERE n.nspname='auth' AND NOT o.rolsuper AND o.oid <> (SELECT oid FROM ao)
    ) offenders ORDER BY offender) AS auth_grant_offenders FROM pg_roles WHERE rolname = current_user`,
  );
  const { owns_no_tables, unprotected_tables, malm_tables, auth_grant_offenders } =
    runtimeRoleSchema.parse(result.rows[0]);
  if (!owns_no_tables) {
    throw new InvariantError('API database role must own no malm tables.');
  }
  if (malm_tables === 0) {
    throw new InvariantError(
      'No malm tables exist; apply the database migrations before starting the API.',
    );
  }
  if (unprotected_tables.length > 0) {
    throw new InvariantError(
      `Forced tenant policies must be enabled on every malm table; missing: ${unprotected_tables.join(', ')}. Apply pending migrations, or add a migration that enables and forces row-level security on these tables.`,
    );
  }
  if (auth_grant_offenders.length > 0) {
    throw new InvariantError(
      `Only malm_auth may access the auth schema; found: ${auth_grant_offenders.join(', ')}. Revoke the listed privileges and role memberships, and give any listed object back to the superuser migrator (ALTER ... OWNER TO); built-in identity tables rely on grants, not row-level security.`,
    );
  }
};

type OrganizationWork<T> = (
  client: Transaction,
  organization: ReturnType<typeof organizationSchema.parse>,
) => Promise<T>;

const runInOrganization = <T>(
  pool: Database,
  principal: ActorPrincipal,
  scope: { work: OrganizationWork<T>; write: boolean },
): Promise<T> => {
  const { work, write } = scope;
  const orgId = principal.org_id;
  return pool.transaction(async (client) => {
    await client.execute(sql`SELECT set_config('malm.org_id', ${orgId}, true)`);
    // The tenant setting scopes every tenant table and the organization row.
    const result = await client.execute(
      sql`SELECT id, status FROM malm.organizations WHERE id = ${orgId}::uuid FOR ${sql.raw(write ? 'NO KEY UPDATE' : 'SHARE')}`,
    );
    if (!result.rows.length) {
      throw new ApiError({
        status: 403,
        code: 'ORG_NOT_ENROLLED',
        message: 'Organization is not enrolled.',
      });
    }
    const organization = organizationSchema.parse(result.rows[0]);
    if (organization.status !== 'active') {
      throw new ApiError({
        status: 403,
        code: 'ORG_SUSPENDED',
        message: 'Organization is suspended.',
      });
    }
    const value = await work(client, organization);
    return value;
  });
};

export const inOrganization = <T>(
  pool: Database,
  principal: ActorPrincipal,
  work: OrganizationWork<T>,
): Promise<T> => runInOrganization(pool, principal, { work, write: false });

export const inOrganizationWrite = <T>(
  pool: Database,
  principal: ActorPrincipal,
  work: OrganizationWork<T>,
): Promise<T> => runInOrganization(pool, principal, { work, write: true });
