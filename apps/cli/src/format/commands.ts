import { relative } from 'node:path';

import { CliError, cliErrors } from '../errors.ts';
import { typedCommand } from '../api-client/account-guidance.ts';
import { formatWorkflowJson } from '../json.ts';
import type { Command } from 'commander';

import { printResult, type OutputMode } from '../presentation.ts';
import { evalFiles } from './eval-files.ts';

const formatFile = async (path: string, check: boolean) => {
  const label = relative(process.cwd(), path);
  try {
    return await formatWorkflowJson(path, check, label);
  } catch (error) {
    if (error instanceof CliError) {
      throw error;
    }
    const reason =
      error instanceof Error ? error.message : 'The workflow file could not be formatted.';
    throw cliErrors.invalidArguments(
      error instanceof SyntaxError ? `${label} is not valid JSON.` : reason,
    );
  }
};

/** Every file is tried, so one run reports every bad one. */
const formatFiles = async (files: string[], check: boolean) => {
  const secrets = new Set<string>();
  const failures: { path: string; error: CliError }[] = [];
  for (const path of files) {
    try {
      for (const secret of await formatFile(path, check)) {
        secrets.add(secret);
      }
    } catch (error) {
      if (!(error instanceof CliError)) {
        throw error;
      }
      failures.push({ path, error });
    }
  }
  const [first, ...rest] = failures;
  if (first && rest.length === 0) {
    throw first.error;
  }
  if (first) {
    throw new CliError({
      code: 'INVALID_ARGUMENTS',
      message: failures.map(({ error }) => error.message).join('\n'),
      hint: 'Fix each listed file, then run malm format --check again.',
      details: { files: failures.map(({ path, error }) => ({ path, ...error.details })) },
      exitCode: 2,
    });
  }
  return [...secrets];
};

export const registerFormatCommand = (program: Command, mode: () => OutputMode): void => {
  program
    .command('format')
    .description('Validate eval.json files offline and rewrite them formatted in place')
    .argument(
      '[paths...]',
      'Eval files, folders (every eval.json inside) or quoted globs; --check defaults to eval.json',
    )
    .option('--check', 'Validate only; never write a file')
    .action(async (paths: string[], options: { check?: true }, command: Command) => {
      const check = options.check === true;
      if (paths.length === 0 && !check) {
        command.error("error: missing required argument 'paths'");
      }
      const inputs = paths.length === 0 ? ['eval.json'] : paths;
      const files = [...new Set((await Promise.all(inputs.map(evalFiles))).flat())];
      const secrets = await formatFiles(files, check);
      const malm = typedCommand(command);
      const save = `run ${malm} eval setup --config <file> to save the evaluation. Setup needs a server: with none yet, run malm server up first.`;
      const next =
        secrets.length === 0
          ? `R${save.slice(1)}`
          : `The files need a key or token from the user's account with the product. Say so in your final answer, and that the user saves it themselves on the page this prints once a Malm server is set up: ${secrets.map((name) => `${malm} secrets connect ${name}`).join(', ')}. Signed in to a Malm server, run it for them and give them the link; skip a secret ${malm} secrets list shows. Then ${save}`;
      printResult({ files, valid: true, ...(check ? {} : { formatted: true }) }, mode(), {
        title: check ? 'Workflow JSON is valid' : 'Workflow JSON validated and formatted',
        fields: files.map((file) => ['File', file]),
        next,
      });
    });
};
