import { afterAll, expect, test } from 'vitest';
import { apiConfigSchema } from '../../apps/api/src/config.schema.ts';
import { createMailer } from '../../apps/api/src/auth/built-in/mail.ts';
import { startFakeSmtp } from '../support/fake-smtp.fixture.ts';

const base = {
  DATABASE_URL: 'postgresql://user:pass@127.0.0.1:5432/malm',
  S3_ENDPOINT: 'http://127.0.0.1:9000',
  S3_ACCESS_KEY_ID: 'key',
  S3_SECRET_ACCESS_KEY: 'secret',
  AUTH_DATABASE_URL: 'postgresql://auth:pass@127.0.0.1:5432/malm',
  BETTER_AUTH_SECRET: 'x'.repeat(32),
  BETTER_AUTH_URL: 'https://malm.example.com',
};
const smtp = {
  SMTP_HOST: 'smtp.example.com',
  SMTP_PORT: '587',
  SMTP_USER: 'mailer',
  SMTP_PASSWORD: 'password',
  SMTP_FROM: 'Malm <noreply@example.com>',
};

test('mail settings are all set or all unset, and a partial set names what is missing', () => {
  expect(apiConfigSchema.safeParse(base).success).toBe(true);
  expect(apiConfigSchema.safeParse({ ...base, SMTP_HOST: '', SMTP_PORT: '' }).success).toBe(true);
  expect(apiConfigSchema.safeParse({ ...base, ...smtp }).success).toBe(true);
  const partial = apiConfigSchema.safeParse({ ...base, SMTP_HOST: 'smtp.example.com' });
  expect(partial.error?.issues.map((issue) => issue.path)).toStrictEqual([
    ['SMTP_PORT'],
    ['SMTP_USER'],
    ['SMTP_PASSWORD'],
    ['SMTP_FROM'],
  ]);
  const noFrom = apiConfigSchema.safeParse({ ...base, ...smtp, SMTP_FROM: '' });
  expect(noFrom.error?.issues.map((issue) => issue.path)).toStrictEqual([['SMTP_FROM']]);
  expect(
    apiConfigSchema.safeParse({ ...base, ...smtp, SMTP_FROM: 'a@b.c\r\nBcc: x@y.z' }).success,
  ).toBe(false);
});

const tls = { rejectUnauthorized: false };
const servers: Awaited<ReturnType<typeof startFakeSmtp>>[] = [];
const start = async (options?: { starttls: boolean }) => {
  const server = await startFakeSmtp(options);
  servers.push(server);
  return server;
};
afterAll(async () => {
  await Promise.all(servers.map((server) => server.close()));
});

test('an invitation goes over STARTTLS to one address, names who invited, escapes names and keeps headers clean', async () => {
  const smtp = await start();
  const errors: string[] = [];
  const mailer = createMailer(smtp.settings, (code) => errors.push(code), tls);
  const link = 'https://malm.example.com/accept-invitation?id=0190-abc';
  const sent = await mailer.invitation({
    to: 'new.person@example.com',
    organization: 'Acme <b>Corp</b>\r\nBcc: evil@example.com',
    inviter: 'Ada\nSubject: forged',
    link,
  });
  expect({ sent, errors, count: smtp.received.length }).toStrictEqual({
    sent: true,
    errors: [],
    count: 1,
  });
  const [mail] = smtp.received;
  expect(mail).toStrictEqual({
    from: '"Malm" <noreply@example.com>',
    to: ['new.person@example.com'],
    subject: 'Ada Subject: forged invited you to Acme <b>Corp</b> Bcc: evil@example.com on Malm',
    text: `Ada Subject: forged invited you to join Acme <b>Corp</b> Bcc: evil@example.com on Malm.\n\nAccept the invitation: ${link}\n\nThe link expires in 48 hours. If you did not expect this, ignore this email.\n`,
    html: `<p>Ada Subject: forged invited you to join Acme &lt;b&gt;Corp&lt;/b&gt; Bcc: evil@example.com on Malm.</p><p><a href="${link}">Accept the invitation</a></p><p>${link}</p><p>The link expires in 48 hours. If you did not expect this, ignore this email.</p>`,
    secure: true,
  });
});

test('a reset email has the link and its one hour lifetime', async () => {
  const smtp = await start();
  const mailer = createMailer(smtp.settings, () => undefined, tls);
  const link = 'https://malm.example.com/reset-password?token=abc123';
  expect(await mailer.reset({ to: 'a@example.com', link })).toBe(true);
  expect(smtp.received[0]?.subject).toBe('Reset your Malm password');
  expect(smtp.received[0]?.text).toContain(link);
  expect(smtp.received[0]?.text).toContain('expires in 1 hour');
});

test('a refused recipient or bad address is a failure with an error code and no link or password in it', async () => {
  const smtp = await start();
  smtp.state.refuseRecipients = true;
  const errors: string[] = [];
  const mailer = createMailer(smtp.settings, (code) => errors.push(code), tls);
  const link = 'https://malm.example.com/accept-invitation?id=secret-id';
  const refused = await mailer.invitation({
    to: 'a@example.com',
    organization: 'A',
    inviter: 'B',
    link,
  });
  const malformed = await mailer.invitation({
    to: 'a@example.com\r\nBcc: x@example.com',
    organization: 'A',
    inviter: 'B',
    link,
  });
  expect({ refused, malformed, errors, count: smtp.received.length }).toStrictEqual({
    refused: false,
    malformed: false,
    errors: ['EENVELOPE', 'UNKNOWN'],
    count: 0,
  });
});

test('the password is never sent without TLS', async () => {
  const smtp = await start({ starttls: false });
  const errors: string[] = [];
  const mailer = createMailer(smtp.settings, (code) => errors.push(code), tls);
  const sent = await mailer.reset({ to: 'a@example.com', link: 'https://malm.example.com/x' });
  expect({
    sent,
    authAttempts: smtp.state.authAttempts,
    count: smtp.received.length,
  }).toStrictEqual({
    sent: false,
    authAttempts: 0,
    count: 0,
  });
  expect(errors).toHaveLength(1);
});
