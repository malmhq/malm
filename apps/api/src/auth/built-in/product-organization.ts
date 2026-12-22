import { eq, sql } from 'drizzle-orm';
import { type AuthDatabase, organization as organizationTable } from './database/schema.ts';

/** The product organization row mirrors each Better Auth organization. */
export const productOrganizations = (database: AuthDatabase) => {
  const linkOrganization = async (organization: { id: string }) => {
    await database.transaction(async (tx) => {
      await tx.execute(sql`SELECT set_config('malm.org_id', ${organization.id}, true)`);
      await tx.execute(
        sql`INSERT INTO malm.organizations(id) VALUES(${organization.id}::uuid) ON CONFLICT(id) DO NOTHING`,
      );
    });
  };

  /**
   * The create hook is the fast path, so check read-only first and write only if a hook
   * failed. The RLS-protected row needs the tenant setting in scope.
   */
  const ensureProductOrganization = async (organization: { id: string }) => {
    const missing = await database.transaction(async (tx) => {
      await tx.execute(sql`SELECT set_config('malm.org_id', ${organization.id}, true)`);
      const linked = await tx.execute(
        sql`SELECT id FROM malm.organizations WHERE id = ${organization.id}::uuid LIMIT 1`,
      );
      return linked.rows.length === 0;
    });
    if (missing) {
      await linkOrganization(organization);
    }
  };

  /**
   * Repairs a product row lost to a hook failure before `inOrganization` reads it; the API-
   * key path repairs from its own read.
   */
  const relinkProductOrganization = async (organizationId: string) => {
    const [organization] = await database
      .select({ name: organizationTable.name })
      .from(organizationTable)
      .where(eq(organizationTable.id, organizationId))
      .limit(1);
    if (organization) {
      await ensureProductOrganization({ id: organizationId });
    }
    return organization?.name;
  };

  return { linkOrganization, ensureProductOrganization, relinkProductOrganization };
};
