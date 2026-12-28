import { randomBytes } from 'node:crypto';
import { and, desc, eq, gt } from 'drizzle-orm';
import { InvariantError, newId } from '@malm/contracts';
import { slugify } from './admin-create.ts';
import { type AuthDatabase, invitation, member, organization, user } from './database/schema.ts';

/** Shared mail providers: a person here never joins another person's organization by domain. */
const publicDomains = new Set([
  'gmail.com',
  'googlemail.com',
  'outlook.com',
  'hotmail.com',
  'live.com',
  'msn.com',
  'yahoo.com',
  'ymail.com',
  'icloud.com',
  'me.com',
  'mac.com',
  'proton.me',
  'protonmail.com',
  'pm.me',
  'aol.com',
  'gmx.com',
  'gmx.net',
  'mail.com',
  'zoho.com',
  'yandex.com',
  'yandex.ru',
  'ya.ru',
  'protonmail.ch',
  'proton.ch',
  'gmx.de',
  'gmx.at',
  'gmx.ch',
  'gmx.fr',
  'gmx.co.uk',
  'web.de',
  'zohomail.com',
  'qq.com',
  'foxmail.com',
  '163.com',
  '126.com',
  'yeah.net',
  'sina.com',
  'sohu.com',
  'live.co.uk',
  'outlook.fr',
  'hotmail.co.uk',
  'hotmail.fr',
  'yahoo.co.uk',
  'yahoo.co.jp',
  'yahoo.fr',
  'yahoo.de',
  'mail.ru',
  'inbox.ru',
  'list.ru',
  'bk.ru',
  'naver.com',
  'daum.net',
  'hanmail.net',
  'rocketmail.com',
  'fastmail.com',
  'tutanota.com',
  'tuta.io',
  'hey.com',
  'comcast.net',
  'att.net',
  'verizon.net',
  'sbcglobal.net',
  'orange.fr',
  'free.fr',
  'laposte.net',
  't-online.de',
  'libero.it',
]);

export type Transaction = Parameters<Parameters<AuthDatabase['transaction']>[0]>[0];

export type Dependencies = {
  database: AuthDatabase;
  linkOrganization: (organization: { id: string }) => Promise<void>;
};

export const addMember = async (
  tx: Transaction,
  membership: { organization_id: string; user_id: string; role: 'owner' | 'member' },
) => {
  await tx.insert(member).values({ id: newId(), created_at: new Date(), ...membership });
};

export const ownerOfDomain = async (tx: Transaction, domain: string) => {
  const [existing] = await tx
    .select({ id: organization.id, name: organization.name, joins: organization.domain_join })
    .from(organization)
    .where(eq(organization.domain, domain))
    .limit(1);
  return existing;
};

/** A new organization holding `domain`, or none; nothing when another one took the domain first. */
const insertOrganization = async (tx: Transaction, name: string, domain: string | null) => {
  const [created] = await tx
    .insert(organization)
    .values({
      id: newId(),
      name,
      slug: `${slugify(name).slice(0, 43)}-${randomBytes(3).toString('hex')}`,
      domain,
      created_at: new Date(),
    })
    .onConflictDoNothing()
    .returning({ id: organization.id });
  return created;
};

/** The newest invitation still waiting for this address. */
export const pendingInvitationFor = async (tx: Transaction, email: string) => {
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

/** Holds the person back from every organization until they choose (`domain-choice.ts`). */
const askToChoose = async (tx: Transaction, userId: string) => {
  await tx.update(user).set({ domain_choice_pending: true }).where(eq(user.id, userId));
};

/** A new organization owned by the person and its id, or nothing when `domain` was taken first. */
const insertOwned = async (
  tx: Transaction,
  { userId, name, domain }: { userId: string; name: string; domain: string | null },
) => {
  const created = await insertOrganization(tx, name, domain);
  if (created) {
    await addMember(tx, { organization_id: created.id, user_id: userId, role: 'owner' });
  }
  return created?.id;
};

/** The exact email domain, and whether it is a company one that organizations may own. */
export const emailDomain = (email: string) => {
  const lower = email.toLowerCase();
  const at = lower.lastIndexOf('@');
  const domain = lower.slice(at + 1);
  return { local: lower.slice(0, at), domain, company: !publicDomains.has(domain) };
};

/** An organization of the person's own with no domain, named after their address. */
export const createPrivateOrganization = async (
  tx: Transaction,
  person: { id: string; email: string },
) => {
  const id = await insertOwned(tx, {
    userId: person.id,
    name: emailDomain(person.email).local.slice(0, 120),
    domain: null,
  });
  if (id === undefined) {
    throw new InvariantError('Could not create an organization for the new user.');
  }
  return id;
};

/**
 * The person's own organization. It claims a company domain that no organization owns (`owned`),
 * and returns nothing when another one claimed it first.
 */
export const createOwnOrganization = async (
  tx: Transaction,
  person: { id: string; email: string },
  owned: boolean,
) => {
  const { domain, company } = emailDomain(person.email);
  return company && !owned
    ? insertOwned(tx, { userId: person.id, name: domain.slice(0, 120), domain })
    : createPrivateOrganization(tx, person);
};

/**
 * The domain rule for a person who just proved their email (code, Google or GitHub):
 * a pending invitation wins and nothing is made for them; a company domain that an organization owns, with joining on, leaves the person to choose;
 * an unowned company domain creates the organization with the person as owner; a public domain,
 * or an owner with joining off, creates a private one. Two first users of a new domain race on
 * the unique `domain`; the loser chooses.
 */
export const joinDomainOrganization =
  ({ database, linkOrganization }: Dependencies) =>
  async (person: { id: string; email: string }) => {
    const { domain, company } = emailDomain(person.email);

    const createdId = await database.transaction(async (tx) => {
      if ((await pendingInvitationFor(tx, person.email)) !== undefined) {
        await askToChoose(tx, person.id);
        return undefined;
      }
      const owner = company ? await ownerOfDomain(tx, domain) : undefined;
      if (owner?.joins) {
        await askToChoose(tx, person.id);
        return undefined;
      }
      // With joining off the person gets a private organization; the domain stays where it is.
      const claimed = await createOwnOrganization(tx, person, owner !== undefined);
      // Lost the race on `domain`: the winner's row is committed now.
      if (claimed === undefined) {
        await askToChoose(tx, person.id);
      }
      return claimed;
    });
    if (createdId) {
      await linkOrganization({ id: createdId });
    }
  };
