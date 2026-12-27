/**
 * Opens a page of the local server in the person's default browser, already signed in. The
 * one-time token goes from the API container into a private file that only the browser reads:
 * never to stdout, a log or a command line.
 */
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { rmSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseJson } from '@malm/contracts';
import { localOrigin } from './address.ts';
import { composeExec } from './compose/services.ts';
import { runProcess } from './process.ts';
import { signInTokenResultSchema } from './server.schema.ts';
import { readServerState } from './state.ts';

const openers: Partial<Record<NodeJS.Platform, string>> = { darwin: 'open', linux: 'xdg-open' };
const signals = ['SIGINT', 'SIGTERM'] as const;

/** Only the server `malm server up` runs here, and only while nothing else can reach it. */
const isOwnServer = async (origin: string) => {
  const state = await readServerState();
  return (
    state !== undefined &&
    localOrigin(state.port) === origin &&
    state.public_origin === undefined &&
    state.publish_address === undefined
  );
};

const mintToken = async (organizationId: string) => {
  const { code, stdout } = await composeExec(runProcess, {
    service: 'api',
    command: ['node', 'dist/auth/built-in/admin.js', 'sign-in-token', '--org', organizationId],
  });
  return code === 0 ? signInTokenResultSchema.parse(parseJson(stdout.trim())).token : undefined;
};

/** A file only this user can read, gone on close and when the command is stopped. */
const redirectFile = async (url: string) => {
  const directory = await mkdtemp(join(tmpdir(), 'malm-sign-in-'));
  const path = join(directory, 'sign-in.html');
  await writeFile(
    path,
    `<!doctype html><script>location.replace(${JSON.stringify(url)})</script>`,
    {
      mode: 0o600,
    },
  );
  const stopped = (signal: NodeJS.Signals) => {
    rmSync(directory, { recursive: true, force: true });
    process.kill(process.pid, signal);
  };
  for (const signal of signals) {
    process.once(signal, stopped);
  }
  const close = async () => {
    for (const signal of signals) {
      process.removeListener(signal, stopped);
    }
    await rm(directory, { recursive: true, force: true });
  };
  return { path, close };
};

/**
 * Returns what removes the file once the browser is done with it, or undefined when nothing was
 * opened: another server, no opener, or no token. The person then signs in themselves.
 */
export const openSignedIn = async ({
  origin,
  organizationId,
  to,
}: {
  origin: string;
  organizationId: string;
  to: string;
}): Promise<(() => Promise<void>) | undefined> => {
  const opener = openers[process.platform];
  if (opener === undefined || !(await isOwnServer(origin))) {
    return undefined;
  }
  const token = await mintToken(organizationId).catch(() => undefined);
  if (token === undefined) {
    return undefined;
  }
  const fragment = new URLSearchParams({ token, to }).toString();
  const file = await redirectFile(`${origin}/local-sign-in#${fragment}`);
  const child = spawn(opener, [file.path], { detached: true, stdio: 'ignore' });
  child.unref();
  try {
    await once(child, 'spawn');
  } catch {
    await file.close();
    return undefined;
  }
  return file.close;
};
