import { resolve } from 'node:path';

import { CliError, cliErrors } from '../errors.ts';
import { formatWorkflowJson } from '../json.ts';
import type { Command } from 'commander';

import { printResult, type OutputMode } from '../presentation.ts';

export const registerFormatCommand = (program: Command, mode: () => OutputMode): void => {
  program
    .command('format')
    .description('Validate eval.json offline and rewrite it formatted in place')
    .argument('<file>', 'Path to the eval file')
    .option('--check', 'Validate only; never write the file')
    .action(async (file: string, options: { check?: true }) => {
      const path = resolve(file);
      let secrets: string[];
      try {
        secrets = await formatWorkflowJson(path, options.check === true);
      } catch (error) {
        if (error instanceof CliError) {
          throw error;
        }
        throw cliErrors.invalidArguments(
          error instanceof SyntaxError
            ? `${file} is not valid JSON.`
            : error instanceof Error
              ? error.message
              : 'The workflow file could not be formatted.',
        );
      }
      const save = 'run malm eval setup --config <file> to save the evaluation.';
      const next =
        secrets.length === 0
          ? `R${save.slice(1)}`
          : `The file names trial secrets (${secrets.join(', ')}). For each one malm secrets list does not show, the user runs malm secrets add <name> --use trial --destination <product origin> in their own terminal and types the value there; when you hand the file over, give them that command. Then ${save}`;
      if (options.check === true) {
        printResult({ path, valid: true }, mode(), {
          title: 'Workflow JSON is valid',
          fields: [['File', path]],
          next,
        });
        return;
      }
      printResult({ path, valid: true, formatted: true }, mode(), {
        title: 'Workflow JSON validated and formatted',
        fields: [['File', path]],
        next,
      });
    });
};
