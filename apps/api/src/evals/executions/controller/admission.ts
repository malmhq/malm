import type { ControllerScope } from '@malm/eval-contracts';
import { readControllerSandboxSelection } from './sandbox/selection.ts';
import { ControllerLaunchSkippedError } from './diagnostics.ts';
import { startControllerJob } from './jobs.ts';
import { recordControllerLaunchFailure } from './launch-failure.ts';
import type { ControllerLoop } from './loop-state.ts';
import { claimTrialWithinBudget } from './execution-budget.ts';
import { jobWaits } from './requeue-pass.ts';
import { controllerAttemptDirectory, runControllerTrials } from './runtime.ts';
import { controllerTelemetry, measureControllerPhase } from './telemetry.ts';
import { controllerTraceparent, pendingControllerAttempts } from './work.ts';

type Selection = Awaited<ReturnType<typeof readControllerSandboxSelection>>;
const selections = new Map<string, Selection>();

/** The organization's sandbox choice, read once per pass rather than per attempt. */
const selectionFor = async (loop: ControllerLoop, orgId: string) => {
  const known = selections.get(orgId);
  if (known) {
    return known;
  }
  const selection = await readControllerSandboxSelection(loop.pool, orgId);
  selections.set(orgId, selection);
  return selection;
};

export const resetSandboxSelections = () => {
  selections.clear();
};

const startTrialRuntime = (
  loop: ControllerLoop,
  { scope, members }: { scope: ControllerScope; members: { scope: ControllerScope }[] },
) => {
  const { config, pool, store, shutdown, active, runtimeManifest } = loop;
  startControllerJob(loop, {
    jobs: active,
    members: [scope],
    work: async () => {
      const launchSecretValues: string[] = [];
      const span = controllerTelemetry.consumer(
        'controller.attempt',
        // A missing trace context only starts a new trace; it never fails the attempt.
        (await controllerTraceparent(pool, scope).catch(() => null)) ?? undefined,
      );
      span.setAttributes({
        'malm.organization.id': scope.org_id,
        'malm.execution.id': scope.execution_id,
        'malm.trial.id': scope.trial_id,
        'malm.attempt': scope.attempt,
      });
      try {
        await controllerTelemetry.run(span, () =>
          measureControllerPhase(
            'runtime',
            () =>
              runControllerTrials({
                config,
                pool,
                store,
                claims: members,
                shutdown: shutdown.signal,
                stdio: runtimeManifest.controller_stdio === true,
                launchSecretValues,
              }),
            scope,
          ),
        );
      } catch (error) {
        if (!shutdown.signal.aborted) {
          await recordControllerLaunchFailure(
            config,
            error instanceof ControllerLaunchSkippedError
              ? error.scopes
              : members.map((member) => member.scope),
            { error, secretValues: launchSecretValues },
          );
        }
        throw error;
      } finally {
        span.end();
      }
    },
    backoffAfterSuccess: false,
  });
};

/** Claim and start one pending attempt, or say why this pass could not. */
type AdmissionPass = { admission: { admitted: number } };

const admitPending = async (
  loop: ControllerLoop,
  pending: Awaited<ReturnType<typeof pendingControllerAttempts>>[number],
  pass: AdmissionPass,
): Promise<'admitted' | 'skipped'> => {
  const { admission } = pass;
  const directory = controllerAttemptDirectory(loop.config, pending);
  if (jobWaits(loop, directory, pending.execution_id)) {
    return 'skipped';
  }
  await selectionFor(loop, pending.org_id);
  const scope = await claimTrialWithinBudget(loop.pool, pending);
  if (!scope) {
    return 'skipped';
  }
  admission.admitted++;
  startTrialRuntime(loop, { scope, members: [{ scope }] });
  return 'admitted';
};

/** One pass over pending attempts; returns whether any attempt was admitted. */
const admitTrialRound = async (loop: ControllerLoop, pass: AdmissionPass) => {
  const { config, pool, shutdown } = loop;
  let progress = false;
  for (const pending of await pendingControllerAttempts(pool, config.CONTROLLER_ID)) {
    shutdown.signal.throwIfAborted();
    const action = await admitPending(loop, pending, pass);
    progress ||= action === 'admitted';
    if (pass.admission.admitted >= 32) {
      break;
    }
  }
  return progress;
};

/** Admit up to 32 new trial attempts per pass. */
export const admitTrialAttempts = async (loop: ControllerLoop) => {
  resetSandboxSelections();
  const pass: AdmissionPass = { admission: { admitted: 0 } };
  for (let round = 0; round < 32 && pass.admission.admitted < 32; round++) {
    if (!(await admitTrialRound(loop, pass))) {
      break;
    }
  }
};
