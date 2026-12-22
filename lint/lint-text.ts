// Lints sample sources at real repository paths for oxlint.config.test.ts.
import { execFile } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { z } from 'zod';

const repository = dirname(import.meta.dirname);
const oxlint = join(repository, 'node_modules/.bin/oxlint');
const roots: string[] = [];

const reportSchema = z.object({
  diagnostics: z.array(
    z.object({ code: z.string().optional(), message: z.string(), help: z.string().optional() }),
  ),
});

export const removeLintRoots = () => {
  for (const root of roots) {
    rmSync(root, { recursive: true, force: true });
  }
};

/** A throwaway copy of the repository's lint setup, so a sample can sit at its real path. */
const lintRoot = () => {
  const root = mkdtempSync(join(tmpdir(), 'malm-oxlint-'));
  roots.push(root);
  for (const file of ['oxlint.config.ts', 'tsconfig.base.json', 'apps/evals/tsconfig.json']) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    copyFileSync(join(repository, file), join(root, file));
  }
  symlinkSync(join(repository, 'lint'), join(root, 'lint'));
  symlinkSync(join(repository, 'node_modules'), join(root, 'node_modules'));
  return root;
};

type Diagnostic = { rule: string; message: string; help: string };

/** Lint `source` as if it were the repository file `filePath`; rules are named `plugin/rule`. */
export const lintText = async (source: string, filePath: string): Promise<Diagnostic[]> => {
  const root = lintRoot();
  mkdirSync(dirname(join(root, filePath)), { recursive: true });
  writeFileSync(join(root, filePath), source);
  const { stdout } = await promisify(execFile)(
    oxlint,
    ['-c', 'oxlint.config.ts', '-f', 'json', filePath],
    { cwd: root },
  ).catch((error: { stdout: string }) => error);
  return reportSchema.parse(JSON.parse(stdout)).diagnostics.map(({ code, message, help }) => ({
    // A diagnostic without a rule is a parse error.
    rule: code?.replace(/^(.*)\((.*)\)$/u, '$1/$2') ?? 'parse',
    message,
    help: help ?? '',
  }));
};

export const rulesFor = async (source: string, filePath: string) =>
  (await lintText(source, filePath)).map(({ rule }) => rule);
