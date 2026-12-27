import { toJsonValue } from '@malm/contracts';
import { CliError } from '../../../errors.ts';
import { shellArgument } from '../../../presentation.ts';
import { accountArguments, accountCommand } from '../../account.ts';
import type { requestPreview, Target } from './execute-request.ts';

/** The server's `malm ...` fix, aimed at the same server, profile and organization. */
const aimed = (account: Target['account'], command: string) =>
  command.replace(
    /^malm /u,
    `${['malm', ...accountArguments(account).map(shellArgument)].join(' ')} `,
  );

type Blocker = Awaited<ReturnType<typeof requestPreview>>['blockers'][number];

const listed = ({ message, hint, fix }: Blocker, index: number) =>
  `${String(index + 1)}. ${message}\n   ${fix ? `Fix (${fix.actor}): ${fix.command}` : hint}`;

/** The preview found blockers: every one of them, with its fix, in one failure. */
export const blockedError = (
  { account, id }: Target,
  preview: Awaited<ReturnType<typeof requestPreview>>,
) => {
  const trials = preview.trial_count ?? preview.trials.length;
  const blockers = preview.blockers.map((blocker) =>
    blocker.fix
      ? { ...blocker, fix: { ...blocker.fix, command: aimed(account, blocker.fix.command) } }
      : blocker,
  );
  return new CliError({
    code: 'EXECUTION_BLOCKED',
    message: `Not ready: ${String(blockers.length)} blocker(s) stop these ${String(trials)} trial(s).\n${blockers.map(listed).join('\n')}`,
    hint: `Fix every blocker, then preview again with ${accountCommand(account, 'eval', 'execute', '--evaluation', id, '--dry-run')}.`,
    details: {
      blockers: toJsonValue(blockers),
      trial_count: trials,
      models_not_checked: preview.models_not_checked,
    },
  });
};
