import { z } from 'zod';
import { blankIsUnset } from '../../env.schema.ts';

/** Optional outgoing mail. Set every SMTP setting or none; blank means unset. */
export const smtpShape = {
  SMTP_HOST: blankIsUnset(z.string().min(1)),
  SMTP_PORT: blankIsUnset(z.coerce.number().int().min(1).max(65535)),
  SMTP_USER: blankIsUnset(z.string().min(1)),
  SMTP_PASSWORD: blankIsUnset(z.string().min(1)),
  /** The sender, such as `Malm <noreply@example.com>`; one line, so it cannot carry another header. */
  SMTP_FROM: blankIsUnset(
    z
      .string()
      .min(1)
      .regex(/^[^\r\n]+$/u),
  ),
};

type SmtpConfig = { [Name in keyof typeof smtpShape]?: unknown };

const smtpNames = [
  'SMTP_HOST',
  'SMTP_PORT',
  'SMTP_USER',
  'SMTP_PASSWORD',
  'SMTP_FROM',
] as const satisfies readonly (keyof typeof smtpShape)[];

/** A partial set is a startup error that names each missing setting. */
export const checkSmtp = (config: SmtpConfig, context: z.RefinementCtx) => {
  const missing = smtpNames.filter((name) => config[name] === undefined);
  if (missing.length === smtpNames.length) {
    return;
  }
  for (const name of missing) {
    context.addIssue({
      code: 'custom',
      path: [name],
      message: `Set all of ${smtpNames.join(', ')} or none of them; ${name} is missing.`,
    });
  }
};

export type MailSettings = {
  host: string;
  port: number;
  user: string;
  password: string;
  from: string;
};

/** The settings when all five are set; `checkSmtp` already refused a partial set. */
export const mailSettings = (config: {
  SMTP_HOST?: string | undefined;
  SMTP_PORT?: number | undefined;
  SMTP_USER?: string | undefined;
  SMTP_PASSWORD?: string | undefined;
  SMTP_FROM?: string | undefined;
}): MailSettings | undefined => {
  const { SMTP_HOST: host, SMTP_PORT: port, SMTP_USER: user } = config;
  const { SMTP_PASSWORD: password, SMTP_FROM: from } = config;
  return host && port && user && password && from
    ? { host, port, user, password, from }
    : undefined;
};
