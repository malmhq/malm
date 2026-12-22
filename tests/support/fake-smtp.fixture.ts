import { simpleParser } from 'mailparser';
import { SMTPServer } from 'smtp-server';
import type { MailSettings } from '../../apps/api/src/auth/built-in/mail.schema.ts';

export const smtpPassword = 'smtp-test-only-password';

export type ReceivedMail = {
  from: string | undefined;
  to: string[];
  subject: string | undefined;
  text: string | undefined;
  html: string | false | undefined;
  secure: boolean;
};

/**
 * Loopback SMTP test server: AUTH only after STARTTLS, can refuse all recipients. `starttls: false` offers plain AUTH, which the mailer must refuse.
 */
export const startFakeSmtp = async ({ starttls = true } = {}) => {
  const received: ReceivedMail[] = [];
  const state = { refuseRecipients: false, authAttempts: 0 };
  const server = new SMTPServer({
    logger: false,
    authOptional: false,
    allowInsecureAuth: !starttls,
    disabledCommands: starttls ? [] : ['STARTTLS'],
    onAuth: (auth, _session, done) => {
      state.authAttempts++;
      if (auth.username === 'mailer' && auth.password === smtpPassword) {
        done(null, { user: auth.username });
        return;
      }
      done(new Error('Invalid login'));
    },
    onRcptTo: (_address, _session, done) => {
      done(state.refuseRecipients ? new Error('Mailbox refused') : null);
    },
    onData: (stream, session, done) => {
      simpleParser(stream).then(
        (mail) => {
          received.push({
            from: mail.from?.text,
            to: [mail.to]
              .flat()
              .flatMap((group) => group?.value.map((one) => one.address ?? '') ?? []),
            subject: mail.subject,
            text: mail.text,
            html: mail.html,
            secure: session.secure,
          });
          done();
        },
        (error: Error) => {
          done(error);
        },
      );
    },
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.server.address();
  if (!address || typeof address === 'string') {
    throw new Error('The fake SMTP server did not bind a TCP port.');
  }
  const settings: MailSettings = {
    host: '127.0.0.1',
    port: address.port,
    user: 'mailer',
    password: smtpPassword,
    from: 'Malm <noreply@example.com>',
  };
  return {
    settings,
    received,
    state,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(resolve);
      }),
  };
};
