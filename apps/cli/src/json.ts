import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';
import { parseJson, type RuntimeValue } from '@malm/contracts';
import { evaluationSetupConfigSchema } from '@malm/eval-contracts';
import { CliError } from './errors.ts';
import { writeFileAtomic } from './files.ts';

/** Render CLI-owned JSON as readable files with one stable trailing newline. */
export const formatJson = (value: RuntimeValue): string => {
  return `${JSON.stringify(value, null, 2)}\n`;
};

/** Validate one editable Malm workflow file offline, then rewrite it formatted unless `check` is set. */
export const formatWorkflowJson = async (path: string, check = false): Promise<void> => {
  if (basename(path) !== 'eval.json') {
    throw new TypeError('Only eval.json can be formatted');
  }
  const value = parseJson(await readFile(path, 'utf8'));
  const checked = evaluationSetupConfigSchema.safeParse(value);
  if (!checked.success) {
    const problems = checked.error.issues.map(
      (issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`,
    );
    throw new CliError({
      code: 'INVALID_ARGUMENTS',
      message: `${basename(path)} is not a valid evaluation:\n${problems.join('\n')}`,
      hint: 'Fix each listed path in eval.json, then run malm format --check eval.json again.',
      exitCode: 2,
    });
  }
  if (check) {
    return;
  }
  await writeFileAtomic(path, formatJson(value));
};
