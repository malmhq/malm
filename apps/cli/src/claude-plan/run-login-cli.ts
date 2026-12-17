import { spawn } from 'node:child_process';
import { stripVTControlCharacters } from 'node:util';
import { claudeOauthTokenPattern } from './claude-plan.schema.ts';
import { CliError } from '../errors.ts';

/** The Claude setup token in `claude setup-token` output, or undefined. */
export const findClaudeToken = (output: string): string | undefined =>
  stripVTControlCharacters(output)
    .split(/\s+/u)
    .findLast((word) => claudeOauthTokenPattern.test(word));

/**
 * Run `claude setup-token` with this terminal's stdin and show its output on stderr,
 * so stdout stays free for the result. Undefined when claude is missing, fails or
 * prints no token; the caller then asks for a paste.
 */
export const runClaudeSetupToken = (): Promise<string | undefined> =>
  new Promise((resolve) => {
    const child = spawn('claude', ['setup-token'], { stdio: ['inherit', 'pipe', 'inherit'] });
    let output = '';
    child.stdout.on('data', (chunk: Buffer) => {
      output += chunk.toString();
      process.stderr.write(chunk);
    });
    child.once('error', () => {
      resolve(undefined);
    });
    child.once('close', (code) => {
      resolve(code === 0 ? findClaudeToken(output) : undefined);
    });
  });

/** Run `codex login` on this terminal so the Codex login on this machine is fresh. */
export const runCodexLogin = (): Promise<void> =>
  new Promise((resolve, reject) => {
    const child = spawn('codex', ['login'], { stdio: 'inherit' });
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
