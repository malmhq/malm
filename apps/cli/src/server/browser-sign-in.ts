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
import { setTimeout as sleep } from 'node:timers/promises';
import { parseJson } from '@malm/contracts';
import { localOrigin } from './address.ts';
import { composeExec } from './compose/services.ts';
import { runProcess } from './process.ts';
import { signInTokenResultSchema } from './server.schema.ts';
import { readServerState } from './state.ts';

const openers: Partial<Record<NodeJS.Platform, string>> = { darwin: 'open', linux: 'xdg-open' };
const signals = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const;
/** An opener still running after this is the browser itself. */
const openerFailureMs = 5000;

/** Only the server `malm server up` runs here, and only while nothing else can reach it. */
const isOwnServer = async (origin: string) => {
  // A record that cannot be read only means no browser opens: `--wait` may be for another server.
  const state = await readServerState().catch(() => null);
  return (
    state !== null &&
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
  const failed = await Promise.race([
    once(child, 'exit').then(([code]) => code !== 0),
    sleep(openerFailureMs, false, { ref: false }),
  ]).catch(() => true);
  child.unref();
  if (failed) {
    await file.close();
    return undefined;
  }
  return file.close;
};
