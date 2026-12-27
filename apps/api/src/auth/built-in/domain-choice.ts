import { and, count, desc, eq, gt } from 'drizzle-orm';
import { APIError, createAuthEndpoint, sessionMiddleware } from 'better-auth/api';
import type { BetterAuthPlugin } from 'better-auth';
import { invitation, member, user } from './database/schema.ts';
import {
  addMember,
  createPrivateOrganization,
  type Dependencies,
  emailDomain,
  ownerOfDomain,
  type Transaction,
} from './domain-organization.ts';

/**
 * The choice a new person of a company domain makes: join the organization that owns it, or
 * have their own. Until then they are a member of nothing, so every API refuses them. Only
 * `user.domain_choice_pending` offers it, so a removed member can never rejoin this way.
 */
type Person = { id: string; email: string };

/** Locks the person's row, so two tabs cannot both choose; false when nothing is pending. */
const claimChoice = async (tx: Transaction, userId: string) => {
  const [pending] = await tx
    .select({ id: user.id })
    .from(user)
    .where(
      and(eq(user.id, userId), eq(user.domain_choice_pending, true), eq(user.email_verified, true)),
    )
    .for('update');
  return pending !== undefined;
};

const nothingToChoose = () =>
  new APIError('CONFLICT', {
    message: 'There is no organization to choose.',
    code: 'NO_DOMAIN_CHOICE',
  });

/** The organization the person may join, or undefined once joining was turned off. */
const joinable = async (tx: Transaction, email: string) => {
  const { domain, company } = emailDomain(email);
  const owner = company ? await ownerOfDomain(tx, domain) : undefined;
  return owner?.joins ? { id: owner.id, name: owner.name, domain } : undefined;
};

const pendingInvitationFor = async (tx: Transaction, email: string) => {
  const [pending] = await tx
    .select({ id: invitation.id })
    .from(invitation)
    .where(
      and(
        eq(invitation.email, email.toLowerCase()),
        eq(invitation.status, 'pending'),
        gt(invitation.expires_at, new Date()),
      ),
    )
    .orderBy(desc(invitation.created_at))
    .limit(1);
  return pending?.id;
};

/** What the person sees next. Joining turned off meanwhile gives them their own organization. */
const readChoice = async (tx: Transaction, person: Person) => {
  if (!(await claimChoice(tx, person.id))) {
    return { status: 'none' as const };
  }
  const invitationId = await pendingInvitationFor(tx, person.email);
  if (invitationId !== undefined) {
    return { status: 'invitation' as const, invitationId };
  }
  const owner = await joinable(tx, person.email);
  if (!owner) {
    return { status: 'created' as const, id: await createPrivateOrganization(tx, person) };
  }
  const [members] = await tx
    .select({ count: count() })
    .from(member)
    .where(eq(member.organization_id, owner.id));
  return {
    status: 'choice' as const,
    organization: { name: owner.name, domain: owner.domain, memberCount: members?.count ?? 0 },
  };
};

export const domainChoice = ({ database, linkOrganization }: Dependencies): BetterAuthPlugin => ({
  id: 'malm-domain-choice',
  endpoints: {
    readDomainChoice: createAuthEndpoint(
      '/malm/domain-choice',
      { method: 'POST', use: [sessionMiddleware] },
      async (ctx) => {
        const result = await database.transaction((tx) => readChoice(tx, ctx.context.session.user));
        if (result.status === 'created') {
          await linkOrganization({ id: result.id });
          return ctx.json({ status: result.status });
        }
        return ctx.json(result);
      },
    ),
    joinDomainChoice: createAuthEndpoint(
      '/malm/domain-choice/join',
      { method: 'POST', use: [sessionMiddleware] },
      async (ctx) => {
        const person = ctx.context.session.user;
        const organizationId = await database.transaction(async (tx) => {
          const owner = (await claimChoice(tx, person.id))
            ? await joinable(tx, person.email)
            : undefined;
          if (!owner) {
            throw nothingToChoose();
          }
          await addMember(tx, { organization_id: owner.id, user_id: person.id, role: 'member' });
          return owner.id;
        });
        return ctx.json({ organizationId });
      },
    ),
    createDomainChoice: createAuthEndpoint(
      '/malm/domain-choice/create',
      { method: 'POST', use: [sessionMiddleware] },
      async (ctx) => {
        const person = ctx.context.session.user;
        const organizationId = await database.transaction(async (tx) => {
          if (!(await claimChoice(tx, person.id))) {
            throw nothingToChoose();
          }
          return createPrivateOrganization(tx, person);
        });
        await linkOrganization({ id: organizationId });
        return ctx.json({ organizationId });
      },
    ),
  },
});
