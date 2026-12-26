import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';
import { parseJson, type RuntimeValue } from '@malm/contracts';
import { parseEvalConfig } from './api-client/evals/setup/references.ts';
import { CliError } from './errors.ts';
import { writeFileAtomic } from './files.ts';

/** Render CLI-owned JSON as readable files with one stable trailing newline. */
export const formatJson = (value: RuntimeValue): string => {
  return `${JSON.stringify(value, null, 2)}\n`;
};

/**
 * Validate one editable Malm workflow file offline, then rewrite it formatted unless `check` is set.
 * Returns the names of the trial secrets the file references.
 */
export const formatWorkflowJson = async (
  path: string,
  check = false,
  label = basename(path),
): Promise<string[]> => {
  const value = parseJson(await readFile(path, 'utf8'));
  const checked = await parseEvalConfig(path, value);
  if (!checked.success) {
    const { details } = checked;
    const problems = details.fields.map(
      (field) => `${field.path.join('.') || '(root)'}: ${field.message}`,
    );
    throw new CliError({
      code: 'INVALID_ARGUMENTS',
      message: `${label} is not a valid evaluation:\n${problems.join('\n')}`,
      hint: `Fix each listed path, then run malm format --check ${path} again.`,
      details,
      exitCode: 2,
    });
  }
  if (!check) {
    await writeFileAtomic(path, formatJson(value));
  }
  const secrets = Object.values(checked.config.env ?? {}).flatMap((entry) =>
    'secret' in entry ? [entry.secret] : [],
  );
  return [...new Set(secrets)];
};
