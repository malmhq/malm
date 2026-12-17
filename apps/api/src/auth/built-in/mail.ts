import type { ConnectionOptions } from 'node:tls';
import { createTransport } from 'nodemailer';
import { errorCode } from '@malm/os-compat';
import { operatorEmailSchema } from './admin.schema.ts';
import { invitationLifetimeSeconds, resetTokenLifetimeSeconds } from './admin-shared.ts';
import type { MailSettings } from './mail.schema.ts';

export type MailStatus = 'sent' | 'failed' | 'off';

export type Mailer = {
  invitation: (input: {
    to: string;
    organization: string;
    inviter: string;
    link: string;
  }) => Promise<boolean>;
  reset: (input: { to: string; link: string }) => Promise<boolean>;
};

const entities: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};
const escapeHtml = (text: string) => text.replaceAll(/[&<>"']/gu, (char) => entities[char] ?? char);

/** Names come from users; a subject takes one plain line, never a line break. */
const oneLine = (text: string) => text.replaceAll(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ').trim();

const lifetime = (seconds: number) => {
  const hours = seconds / 3600;
  return `${String(hours)} ${hours === 1 ? 'hour' : 'hours'}`;
};

type Message = {
  to: string;
  subject: string;
  intro: string;
  outro: string;
  link: string;
  action: string;
};

const html = ({ intro, outro, link, action }: Message) =>
  `<p>${escapeHtml(intro)}</p><p><a href="${escapeHtml(link)}">${escapeHtml(action)}</a></p><p>${escapeHtml(link)}</p><p>${escapeHtml(outro)}</p>`;

/**
 * Port 465 is implicit TLS. Every other port must upgrade with STARTTLS, so the
 * password never goes out in clear text. No attachments, images or tracking.
 */
export const createMailer = (
  settings: MailSettings,
  onError: (code: string) => void,
  tls?: ConnectionOptions,
): Mailer => {
  const secure = settings.port === 465;
  const transport = createTransport({
    host: settings.host,
    port: settings.port,
    secure,
    requireTLS: !secure,
    auth: { user: settings.user, pass: settings.password },
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
    disableFileAccess: true,
    disableUrlAccess: true,
    ...(tls ? { tls } : {}),
  });
  const deliver = async (message: Message) => {
    try {
      // Better Auth already checked the address; a plain one-line address cannot add a header.
      operatorEmailSchema.parse(message.to);
      await transport.sendMail({
        from: settings.from,
        to: message.to,
        subject: message.subject,
        text: `${message.intro}\n\n${message.action}: ${message.link}\n\n${message.outro}\n`,
        html: html(message),
      });
      return true;
    } catch (error) {
      onError(errorCode(error) ?? 'UNKNOWN');
      return false;
    }
  };
  return {
    invitation: ({ to, organization, inviter, link }) =>
      deliver({
        to,
        subject: `${oneLine(inviter)} invited you to ${oneLine(organization)} on Malm`,
        intro: `${oneLine(inviter)} invited you to join ${oneLine(organization)} on Malm.`,
        outro: `The link expires in ${lifetime(invitationLifetimeSeconds)}. If you did not expect this, ignore this email.`,
        link,
        action: 'Accept the invitation',
      }),
    reset: ({ to, link }) =>
      deliver({
        to,
        subject: 'Reset your Malm password',
        intro: 'Someone asked to reset your Malm password.',
        outro: `The link expires in ${lifetime(resetTokenLifetimeSeconds)} and works once. If it was not you, ignore this email.`,
        link,
        action: 'Reset your password',
      }),
  };
};
