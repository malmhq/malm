import { eq } from 'drizzle-orm';
import { type AuthDatabase, organization as organizationTable } from './database/schema.ts';

/** The object key in `auth.organization.logo`, which only the server writes. */
export const organizationLogos = (database: AuthDatabase) => ({
  read: async (organizationId: string) => {
    const [row] = await database
      .select({ logo: organizationTable.logo })
      .from(organizationTable)
      .where(eq(organizationTable.id, organizationId))
      .limit(1);
    return row?.logo ?? null;
  },
  /** Returns the replaced key; the row lock hands each one to exactly one of two racing uploads. */
  replace: (organizationId: string, key: string) =>
    database.transaction(async (tx) => {
      const [row] = await tx
        .select({ logo: organizationTable.logo })
        .from(organizationTable)
        .where(eq(organizationTable.id, organizationId))
        .for('update');
      await tx
        .update(organizationTable)
        .set({ logo: key })
        .where(eq(organizationTable.id, organizationId));
      return row?.logo ?? null;
    }),
});

export type OrganizationLogos = ReturnType<typeof organizationLogos>;
