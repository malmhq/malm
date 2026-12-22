import { randomBytes } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { InvariantError, newId } from '@malm/contracts';
import { slugify } from './admin-create.ts';
import { type AuthDatabase, member, organization } from './database/schema.ts';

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

type Transaction = Parameters<Parameters<AuthDatabase['transaction']>[0]>[0];

type Dependencies = {
  database: AuthDatabase;
  linkOrganization: (organization: { id: string }) => Promise<void>;
};

const addMember = async (
  tx: Transaction,
  membership: { organization_id: string; user_id: string; role: 'owner' | 'member' },
) => {
  await tx.insert(member).values({ id: newId(), created_at: new Date(), ...membership });
};

const ownerOfDomain = async (tx: Transaction, domain: string) => {
  const [existing] = await tx
    .select({ id: organization.id, joins: organization.domain_join })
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

/**
 * Makes the person the owner of a new organization and returns its id. When another first user
 * took `domain` meanwhile, joins that one instead and returns nothing.
 */
const createOrJoin = async (
  tx: Transaction,
  { userId, name, domain }: { userId: string; name: string; domain: string | null },
) => {
  const created = await insertOrganization(tx, name, domain);
  if (created) {
    await addMember(tx, { organization_id: created.id, user_id: userId, role: 'owner' });
    return created.id;
  }
  // Lost the race on `domain`: the winner's row is committed now.
  const winner = domain === null ? undefined : await ownerOfDomain(tx, domain);
  if (!winner) {
    throw new InvariantError('Could not create an organization for the new user.');
  }
  await addMember(tx, { organization_id: winner.id, user_id: userId, role: 'member' });
  return undefined;
};

/**
 * The domain rule for a person who just proved their email (code, Google or GitHub):
 * a company domain joins the organization that owns the exact domain as a member, or
 * creates it with the person as owner; a public domain, or an owner with joining off,
 * creates a private one. Two first users of a new domain race on the unique `domain`;
 * the loser joins the winner.
 */
export const joinDomainOrganization =
  ({ database, linkOrganization }: Dependencies) =>
  async (person: { id: string; email: string }) => {
    const email = person.email.toLowerCase();
    const at = email.lastIndexOf('@');
    const domain = email.slice(at + 1);
    const company = !publicDomains.has(domain);

    const createdId = await database.transaction(async (tx) => {
      const owner = company ? await ownerOfDomain(tx, domain) : undefined;
      if (owner?.joins) {
        await addMember(tx, { organization_id: owner.id, user_id: person.id, role: 'member' });
        return undefined;
      }
      // With joining off the person gets a private organization; the domain stays where it is.
      const claims = company && !owner;
      const name = (claims ? domain : email.slice(0, at)).slice(0, 120);
      return createOrJoin(tx, { userId: person.id, name, domain: claims ? domain : null });
    });
    if (createdId) {
      await linkOrganization({ id: createdId });
    }
  };
