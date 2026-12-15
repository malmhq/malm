import { randomBytes } from 'node:crypto';
import { parseJson } from '@malm/contracts';
import { CliError } from '../../errors.ts';
import { redactToolOutput } from '../failures.ts';
import type { runProcess } from '../process.ts';
import { adminCreateResultSchema, adminErrorSchema } from '../server.schema.ts';

export type ServerAdminIdentity = {
  email: string;
  name: string;
  org: string;
  slug?: string | undefined;
};

const adminSuffixBytes = 3;

/** A fresh organization name and slug for the install; the email is the same on every server. */
export const generateServerAdmin = (): ServerAdminIdentity => {
  const suffix = randomBytes(adminSuffixBytes).toString('hex');
  return {
    email: 'admin@malm.local',
    name: 'Malm Admin',
    org: `Malm ${suffix}`,
    slug: `malm-${suffix}`,
  };
};

/** The identity a first install generates, or the one the record already holds. */
export const serverAdminFor = (existing: { admin?: ServerAdminIdentity | undefined } | undefined) =>
  existing?.admin ?? generateServerAdmin();

/** 144 bits of randomness from node:crypto; it only ever travels over stdin and one terminal print. */
export const generateAdminPassword = (): string => randomBytes(18).toString('base64url');

/** The admin command prints one JSON line on stderr when it fails. */
const adminErrorFrom = (stderr: string) => {
  const line = stderr.trim().split('\n').findLast(Boolean);
  try {
    const parsed = adminErrorSchema.safeParse(parseJson(line ?? ''));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
};

export const adminResultFrom = (stdout: string) => {
  const line = stdout.trim().split('\n').findLast(Boolean);
  try {
    const parsed = adminCreateResultSchema.safeParse(parseJson(line ?? ''));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
};

export const adminCreateFailure = (result: Awaited<ReturnType<typeof runProcess>>) => {
  const stderr = redactToolOutput(result.stderr);
  if (/(?:Cannot find (?:module|package)|MODULE_NOT_FOUND)/u.test(result.stderr)) {
    return new CliError({
      code: 'ADMIN_ENTRY_MISSING',
      message: 'The API image does not contain the built-in admin command.',
      hint: 'Add admin to the API build entries, rebuild the image, and run malm server up again. The local server was left running.',
      ...(stderr ? { details: { stderr } } : {}),
    });
  }
  const failure = adminErrorFrom(result.stderr);
  return new CliError({
    code: 'ADMIN_CREATE_FAILED',
    message: failure?.message ?? 'Creating the first admin failed.',
    hint: 'Inspect the reported admin error, then run malm server up again.',
    details: {
      ...(failure ? { admin_code: failure.code, admin_message: failure.message } : {}),
      ...(stderr ? { stderr } : {}),
    },
  });
};
