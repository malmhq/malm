import { join } from 'node:path';
import { InvariantError, parseJson, redactKnownValues } from '@malm/contracts';
import { controllerRuntimeResultSchema } from '@malm/eval-contracts';
import type { ControllerRuntimeResult } from '@malm/eval-contracts';
import { ControllerLaunchSkippedError, controlStrippedText } from '../diagnostics.ts';
import { holdTrialFinalization, markTrialUncertain } from '../ownership-release.ts';
import { saveControllerFact } from '../state.ts';
import type { RuntimeMember } from './members.ts';
import { readDeliveredSecrets } from './provider-runtime.ts';
import { stopPlacement } from './session.ts';
import type { RuntimeSession } from './session.ts';

type ChildExit = { code: number | null; stdout: string; stderr: string };
type RuntimeOutcome = {
  child: ChildExit;
  outcome: ControllerRuntimeResult | null;
  redact: (output: string) => string;
};

const assertOwnedOutcome = (
  session: RuntimeSession,
  { child, outcome }: Omit<RuntimeOutcome, 'redact'>,
) => {
  if (
    outcome &&
    (outcome.execution_id !== session.scope.execution_id ||
      (child.code !== 0 && outcome.status === 'completed'))
  ) {
    throw new InvariantError(
      'Runtime outcome differs from its assigned execution or process exit.',
    );
  }
};

/** Nesting too deep to validate is an unparsed outcome, like a schema mismatch; members still settle. */
const decodeRuntimeStdout = (stdout: string): unknown => {
  try {
    return parseJson(stdout.trim() || 'null');
  } catch (error) {
    if (error instanceof RangeError) {
      return null;
    }
    throw error;
  }
};

const readRuntimeOutcome = (session: RuntimeSession, child: ChildExit) => {
  const result = controllerRuntimeResultSchema.safeParse(decodeRuntimeStdout(child.stdout));
  const outcome = result.success ? result.data : null;
  assertOwnedOutcome(session, { child, outcome });
  return outcome;
};

const exitConfirms = ({
  code,
  status,
}: {
  code: number | null;
  status: ControllerRuntimeResult['status'];
}) => code === (status === 'completed' ? 0 : 1);

/** The runtime's own result for this member, when its exit confirms that result. */
const confirmedResult = (
  session: RuntimeSession,
  member: RuntimeMember,
  { outcome, child: { code } }: RuntimeOutcome,
) => {
  if (!outcome || session.controlFailure || member.cancel.signal.aborted) {
    return null;
  }
  return exitConfirms({ code, status: outcome.status })
    ? {
        execution_id: session.scope.execution_id,
        resources: outcome.resources,
        status: outcome.status,
      }
    : null;
};

const settleGrantedMember = async (
  session: RuntimeSession,
  member: RuntimeMember,
  settled: RuntimeOutcome,
) => {
  const { pool, scope } = session;
  const { granted } = member;
  if (!granted) {
    return;
  }
  await stopPlacement(session, member, granted);
  const confirmed = confirmedResult(session, member, settled);
  await saveControllerFact(join(member.root, 'outcome.json'), {
    scope: member.scope,
    result: confirmed ?? { execution_id: scope.execution_id, status: 'unknown' },
    directory: session.assignment.assignment.directory,
  });
  await holdTrialFinalization(pool, member.scope, { uncertain: confirmed === null });
};

const settleMember = async (
  session: RuntimeSession,
  member: RuntimeMember,
  outcome: RuntimeOutcome,
) => {
  const { child, redact } = outcome;
  await saveControllerFact(join(member.root, 'runtime-exit.json'), {
    scope: member.scope,
    code: child.code,
    stdout: redact(child.stdout),
    stderr: redact(child.stderr),
  });
  if (!member.granted) {
    if (!member.denied) {
      await markTrialUncertain(session.pool, member.scope);
    }
    return;
  }
  await settleGrantedMember(session, member, outcome);
};

/** The runtime's line naming why nothing launched; `stderr` arrives redacted. */
export const harborFailureLine = ({ code, stderr }: Pick<ChildExit, 'code' | 'stderr'>) => {
  // A sandbox that could not be created is a trial error to Harbor, which still exits zero.
  const prefix = code === 0 ? 'sandbox launch failed: ' : 'runtime job exited ';
  return stderr
    .split(/\r?\n/u)
    .map((line) => controlStrippedText(line))
    .findLast((line) => line.startsWith(prefix));
};

/**
 * A claimed attempt that returns from the runtime without ever requesting a launch has no
 * recorded cause; recovery would otherwise release it as an unexplained abandonment. A denied
 * request, cancellation, preparation hold, observation failure or sibling stop already names its
 * own outcome and must not become a launch failure. Name only the never-requested attempts of a
 * runtime where no member reported an intentional denial.
 */
const assertLaunchRequested = (
  members: RuntimeMember[],
  { code, stderr }: ChildExit,
  redact: (output: string) => string,
) => {
  const intentionalDenial = members.some((member) => member.denied);
  const skipped = intentionalDenial
    ? []
    : members.filter((member) => !member.granted && !member.requested);
  if (skipped.length === 0) {
    return;
  }
  const harborFailure = harborFailureLine({ code, stderr: redact(stderr) });
  throw new ControllerLaunchSkippedError(
    skipped.map((member) => member.scope),
    'The runtime finished without launching ' +
      (skipped.length === 1 ? 'the claimed attempt' : 'one or more claimed attempts') +
      ': no launch was requested' +
      (harborFailure ? ': ' + harborFailure.slice(0, 256) : '') +
      '.',
  );
};

/** Journal every member's exit and outcome, then surface the runtime's first failure. */
export const settleRuntime = async (session: RuntimeSession, child: ChildExit) => {
  const members = [...session.members.values()];
  const delivered = await Promise.all(
    members.map(async (member) => (await readDeliveredSecrets(member.root)).secrets),
  );
  const secrets = [
    ...members.flatMap((member) => [member.model.nonce, ...member.targets.secrets]),
    ...Object.values(session.provider.credentials),
    ...(session.provider.deliveredModelKey ? [session.provider.deliveredModelKey] : []),
    ...delivered.flat(),
  ];
  const redact = (output: string) => redactKnownValues(output, secrets, '[REDACTED]');
  const outcome = readRuntimeOutcome(session, child);
  const settlements = await Promise.allSettled(
    members.map((member) => settleMember(session, member, { child, outcome, redact })),
  );
  const rejected = settlements.find((settlement) => settlement.status === 'rejected');
  if (rejected) {
    throw rejected.reason;
  }
  if (session.controlFailure) {
    throw session.controlFailure;
  }
  assertLaunchRequested(members, child, redact);
};
