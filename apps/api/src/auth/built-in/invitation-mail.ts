import { createAuthMiddleware } from 'better-auth/api';
import type { BetterAuthPlugin } from 'better-auth';
import { apiLogger } from '../../observability/logger.ts';
import { invitationLink } from './admin-shared.ts';
import { createMailer, type Mailer } from './mail.ts';
import { createdInvitationSchema, invitationEmailDataSchema } from './invitation-mail.schema.ts';
import type { MailSettings } from './mail.schema.ts';

/** The API process logs the error code of a failed send, never an address, link or token. */
export const apiMailer = (settings: MailSettings): Mailer =>
  createMailer(settings, (code) => {
    apiLogger.warn({ mail_error_code: code }, 'An email did not go out.');
  });

/**
 * Better Auth's `sendInvitationEmail` hook and a response field. The hook never throws, so a failed
 * send cannot lose the invitation; the plugin tells the members page what happened with
 * `email: "sent" | "failed"` on the `invite-member` response. Without a mailer the hook does nothing
 * and the response is unchanged.
 */
export const invitationMail = (mail: Mailer | undefined, baseUrl: string) => {
  const outcomes = new Map<string, 'sent' | 'failed'>();
  const send = async (data: unknown) => {
    const parsed = invitationEmailDataSchema.safeParse(data);
    if (!mail || !parsed.success) {
      return;
    }
    const invitation = parsed.data;
    const sent = await mail.invitation({
      to: invitation.email,
      organization: invitation.organization.name,
      inviter: invitation.inviter.user.name,
      link: invitationLink(baseUrl, invitation.id),
    });
    outcomes.set(invitation.id, sent ? 'sent' : 'failed');
  };
  const plugin = {
    id: 'malm-invitation-mail',
    hooks: {
      after: [
        {
          matcher: (ctx) => ctx.path === '/organization/invite-member',
          handler: createAuthMiddleware(async (ctx) => {
            const returned = createdInvitationSchema.safeParse(ctx.context.returned);
            const email = returned.data && outcomes.get(returned.data.id);
            if (!returned.data || !email) {
              return;
            }
            outcomes.delete(returned.data.id);
            return ctx.json({ ...returned.data, email });
          }),
        },
      ],
    },
  } satisfies BetterAuthPlugin;
  return { send, plugin };
};
