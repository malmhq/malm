import { spawn, type StdioOptions } from 'node:child_process';

/** A sign-in CLI's own output goes to stderr, so stdout keeps only the command's result. */
const signInStdio: StdioOptions = ['inherit', process.stderr.fd, 'inherit'];

/**
 * Run `claude setup-token` on this terminal. Its output is never captured: a wrapped
 * token can be cut and still look valid, so the user pastes what it printed. Resolves
 * to one line saying why it did not finish, or undefined when it did.
 */
export const runClaudeSetupToken = (): Promise<string | undefined> =>
  new Promise((resolve) => {
    const child = spawn('claude', ['setup-token'], { stdio: signInStdio });
    child.once('error', () => {
      resolve('The Claude CLI is not installed or not on PATH.');
    });
    child.once('close', (code) => {
      resolve(code === 0 ? undefined : 'claude setup-token did not finish successfully.');
    });
  });
