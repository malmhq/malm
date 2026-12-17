import { spawn, type StdioOptions } from 'node:child_process';
import { CliError } from '../errors.ts';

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

/** Run `codex login` on this terminal so the Codex login on this machine is fresh. */
export const runCodexLogin = (): Promise<void> =>
  new Promise((resolve, reject) => {
    const child = spawn('codex', ['login'], { stdio: signInStdio });
    child.once('error', () => {
      reject(
        new CliError({
          code: 'AI_PROVIDER_CLI_MISSING',
          message: 'The Codex CLI is not installed or not on PATH.',
          hint: 'Install the Codex CLI (npm install -g @openai/codex), then run malm ai-providers add chatgpt-plan again.',
        }),
      );
    });
    child.once('close', (code) => {
      if (code === 0) {
        resolve();
        return;
      }
      reject(
        new CliError({
          code: 'AI_PROVIDER_SETUP_FAILED',
          message: 'codex login did not finish successfully.',
          hint: 'Run codex login yourself and sign in with ChatGPT, then run malm ai-providers add chatgpt-plan again.',
        }),
      );
    });
  });
