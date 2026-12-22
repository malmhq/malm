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

/**
 * The domain rule for a person who just proved their email (code, Google or GitHub):
 * a company domain joins the organization that owns the exact domain as a member, or
 * creates it with the person as owner; a public domain always creates a private one.
 * Two first users of a new domain race on the unique `domain`; the loser joins the winner.
 */
export const joinDomainOrganization =
  ({ database, linkOrganization }: Dependencies) =>
  async (person: { id: string; email: string }) => {
    const email = person.email.toLowerCase();
    const at = email.lastIndexOf('@');
    const domain = email.slice(at + 1);
    const company = !publicDomains.has(domain);

    const joinExisting = async (tx: Transaction) => {
      const [existing] = await tx
        .select({ id: organization.id })
        .from(organization)
        .where(eq(organization.domain, domain))
        .limit(1);
      if (!existing) {
        return false;
      }
      await tx.insert(member).values({
        id: newId(),
        organization_id: existing.id,
        user_id: person.id,
        role: 'member',
        created_at: new Date(),
      });
      return true;
    };

    const createdId = await database.transaction(async (tx) => {
      if (company && (await joinExisting(tx))) {
        return undefined;
      }
      const name = (company ? domain : email.slice(0, at)).slice(0, 120);
      const [created] = await tx
        .insert(organization)
        .values({
          id: newId(),
          name,
          slug: `${slugify(name).slice(0, 43)}-${randomBytes(3).toString('hex')}`,
          domain: company ? domain : null,
          created_at: new Date(),
        })
        .onConflictDoNothing()
        .returning({ id: organization.id });
      if (!created) {
        // Lost the race on `domain`: the winner's row is committed now.
        if (!company || !(await joinExisting(tx))) {
          throw new InvariantError('Could not create an organization for the new user.');
        }
        return undefined;
      }
      await tx.insert(member).values({
        id: newId(),
        organization_id: created.id,
        user_id: person.id,
        role: 'owner',
        created_at: new Date(),
      });
      return created.id;
    });
    if (createdId) {
      await linkOrganization({ id: createdId });
    }
  };
