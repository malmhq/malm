import { access, rm } from 'node:fs/promises';
import type { ControllerScope } from '@malm/eval-contracts';
import { isUnrecoverableControllerCode } from './diagnostics.ts';
import { readControllerLaunchFailure } from './launch-failure.ts';
import type { ControllerLoop } from './loop-state.ts';
import { readRecoveryFacts } from './recovery-facts.ts';
import type { RecoveryFacts } from './recovery-facts.ts';
import { releaseNoStart } from './recovery-no-start.ts';
import { requeueAttempt, uncheckedStartMark } from './requeue.ts';
import { stopSandboxesByLabel } from './sandbox/provider.ts';

/** A trial whose start keeps failing ends with its last cause after this many starts. */
const startAttempts = 3;

/** No launch was recorded, or its placement was never journaled, and no task started. */
const neverLaunched = ({ row, requested, placement }: RecoveryFacts) =>
  !row.task_may_have_started &&
  (!row.launch_intent || Boolean(requested?.placement_protocol && !placement));

/** An earlier start of this attempt reached a provider that could not be checked for a leftover sandbox. */
const earlierUncheckedStart = (root: string) =>
  access(uncheckedStartMark(root)).then(
    () => true,
    () => false,
  );

/** Stops what the start left behind; a provider that cannot look leaves the release unconfirmed. */
const releaseAfterStop = async (facts: RecoveryFacts) => {
  const checked = facts.fact
    ? await stopSandboxesByLabel(facts.config, facts.fact.operation)
    : true;
  return releaseNoStart(
    facts,
    checked && !(await earlierUncheckedStart(facts.root)) ? 'removed' : 'unconfirmed',
  );
};

/** Releases the attempt and drops the mark of its earlier unchecked starts. */
const releaseAttempt = async (facts: RecoveryFacts, release: () => Promise<string>) => {
  const released = await release();
  await rm(uncheckedStartMark(facts.root), { force: true });
  return released;
};

/**
 * An attempt that never launched is released. A failed start reruns from the start until its
 * cause cannot succeed on a retry or its starts run out; a started task always reruns.
 */
export const recoverControllerAttempt = async (
  loop: Pick<ControllerLoop, 'config' | 'pool' | 'startFailures'>,
  scope: ControllerScope,
) => {
  const { config, pool, startFailures } = loop;
  const facts = await readRecoveryFacts(config, pool, scope);
  if (neverLaunched(facts)) {
    startFailures.delete(facts.root);
    return releaseAttempt(facts, async () =>
      releaseNoStart(
        facts,
        (await earlierUncheckedStart(facts.root)) ? 'unconfirmed' : 'not_requested',
      ),
    );
  }
  if (facts.row.task_may_have_started) {
    startFailures.delete(facts.root);
    await requeueAttempt(config, pool, scope);
    return 'requeued';
  }
  const failures = (startFailures.get(facts.root) ?? 0) + 1;
  const failure = await readControllerLaunchFailure(config, scope);
  if (failures >= startAttempts || (failure && isUnrecoverableControllerCode(failure.cause.code))) {
    const released = await releaseAttempt(facts, () => releaseAfterStop(facts));
    startFailures.delete(facts.root);
    return released;
  }
  await requeueAttempt(config, pool, scope);
  startFailures.set(facts.root, failures);
  return 'requeued';
};
