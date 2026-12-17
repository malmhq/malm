import { randomBytes } from 'node:crypto';
import { DrizzleQueryError } from 'drizzle-orm';
import { APIError, createAuthEndpoint, sessionMiddleware } from 'better-auth/api';
import type { BetterAuthPlugin } from 'better-auth';
import { newId } from '@malm/contracts';
import { slugify } from './admin-create.ts';
import { type AuthDatabase, member, organization } from './database/schema.ts';
import {
  createOwnOrganizationBodySchema,
  uniqueViolationSchema,
} from './self-serve-organization.schema.ts';

/**
 * Open sign-up lets a person create the one organization of their own. The
 * unique `created_by_user_id` column is the limit, so two simultaneous requests
 * cannot both succeed; memberships in other organizations do not count. The
 * slug and the product organization link follow `create-admin`.
 */
type Dependencies = {
  database: AuthDatabase;
  linkOrganization: (organization: { id: string }) => Promise<void>;
};

const isUniqueViolation = (error: unknown, constraint: string) => {
  const parsed = uniqueViolationSchema.safeParse(
    error instanceof DrizzleQueryError ? error.cause : error,
  );
  return parsed.success && parsed.data.constraint === constraint;
};

const insertOrganization = (
  database: AuthDatabase,
  input: { userId: string; name: string; slug: string },
) =>
  database.transaction(async (tx) => {
    const [created] = await tx
      .insert(organization)
      .values({
        id: newId(),
        name: input.name,
        slug: input.slug,
        created_at: new Date(),
        created_by_user_id: input.userId,
      })
      .onConflictDoNothing({ target: organization.slug })
      .returning({ id: organization.id, name: organization.name, slug: organization.slug });
    if (!created) {
      return undefined;
    }
    await tx.insert(member).values({
      id: newId(),
      organization_id: created.id,
      user_id: input.userId,
      role: 'owner',
      created_at: new Date(),
    });
    return created;
  });

export const selfServeOrganization = ({
  database,
  linkOrganization,
}: Dependencies): BetterAuthPlugin => ({
  id: 'malm-self-serve-organization',
  rateLimit: [{ pathMatcher: (path) => path === '/malm/organization/create', window: 60, max: 5 }],
  endpoints: {
    createOwnOrganization: createAuthEndpoint(
      '/malm/organization/create',
      {
        method: 'POST',
        body: createOwnOrganizationBodySchema,
        use: [sessionMiddleware],
      },
      async (ctx) => {
        // Otherwise someone could use up the real owner's one organization with their address.
        if (!ctx.context.session.user.emailVerified) {
          throw new APIError('FORBIDDEN', {
            message: 'Verify your email address before you create an organization.',
            code: 'EMAIL_NOT_VERIFIED',
          });
        }
        const userId = ctx.context.session.user.id;
        const { name } = ctx.body;
        const base = slugify(name);
        let created: Awaited<ReturnType<typeof insertOrganization>>;
        try {
          created =
            (await insertOrganization(database, { userId, name, slug: base })) ??
            (await insertOrganization(database, {
              userId,
              name,
              slug: `${base.slice(0, 43)}-${randomBytes(3).toString('hex')}`,
            }));
        } catch (error) {
          if (isUniqueViolation(error, 'organization_created_by_user_id_unique')) {
            throw new APIError('CONFLICT', {
              message: 'You already created an organization.',
              code: 'ORGANIZATION_LIMIT_REACHED',
            });
          }
          throw error;
        }
        if (!created) {
          throw new APIError('CONFLICT', {
            message: 'Try another organization name.',
            code: 'ORGANIZATION_SLUG_CONFLICT',
          });
        }
        await linkOrganization({ id: created.id });
        return ctx.json(created);
      },
    ),
  },
});
