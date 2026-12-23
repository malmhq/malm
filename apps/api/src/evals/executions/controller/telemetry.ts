import type { ControllerScope } from '@malm/eval-contracts';
import { createTelemetry } from '../../../observability/telemetry.ts';
import { controllerLogger } from '../../../observability/logger.ts';
import { controllerPhaseDuration, meter } from '../../../observability/instruments.ts';
import type { ControllerLoop } from './loop-state.ts';

export const controllerTelemetry = createTelemetry({
  serviceName: 'malm-execution-controller',
  logger: controllerLogger,
});
type Phase =
  | 'runtime'
  | 'stop'
  | 'capture_queue'
  | 'collection'
  | 'upload'
  | 'verification'
  | 'release'
  | 'review'
  | 'analysis';
/** A trial scope, or an analysis claim, which has no trial or attempt. */
type PhaseScope = Pick<ControllerScope, 'org_id' | 'execution_id' | 'request_id'> &
  Partial<Pick<ControllerScope, 'trial_id' | 'attempt'>>;
const agents = new Map<string, 'task' | 'debrief'>();
/** Measured work running in this process now, by phase. */
const running = new Map<Phase, number>();

export const observeControllerPhase = (
  phase: Phase,
  seconds: number,
  {
    scope,
    outcome = 'completed',
  }: { scope?: PhaseScope | undefined; outcome?: 'completed' | 'failed' } = {},
) => {
  controllerPhaseDuration.record(seconds, { phase, outcome });
  controllerLogger.info({
    event: 'controller_phase_finished',
    phase,
    outcome,
    duration_ms: seconds * 1000,
    ...(scope
      ? {
          organization_id: scope.org_id,
          execution_id: scope.execution_id,
          request_id: scope.request_id,
          trial_id: scope.trial_id,
          attempt: scope.attempt,
        }
      : {}),
  });
};

const measure = async <T>(run: {
  phase: Phase;
  work: () => Promise<T>;
  scope?: PhaseScope | undefined;
  failed: (result: T) => boolean;
}) => {
  const { phase, work, scope, failed } = run;
  const started = performance.now();
  running.set(phase, (running.get(phase) ?? 0) + 1);
  try {
    const result = await work();
    observeControllerPhase(phase, (performance.now() - started) / 1000, {
      scope,
      ...(failed(result) ? { outcome: 'failed' as const } : {}),
    });
    return result;
  } catch (error) {
    observeControllerPhase(phase, (performance.now() - started) / 1000, {
      scope,
      outcome: 'failed',
    });
    throw error;
  } finally {
    running.set(phase, (running.get(phase) ?? 0) - 1);
  }
};

export const measureControllerPhase = <T>(
  phase: Phase,
  work: () => Promise<T>,
  scope?: PhaseScope,
) => measure({ phase, work, scope, failed: () => false });

/** Like measureControllerPhase for work that settles its own failure and resolves true for it. */
export const measureControllerExecution = (
  phase: Phase,
  work: () => Promise<boolean>,
  scope?: PhaseScope,
) => measure({ phase, work, scope, failed: (failed) => failed });

export const observeControllerAgent = (
  scope: ControllerScope,
  phase: 'task' | 'debrief',
  active: boolean,
) => {
  const key = `${scope.execution_id}/${scope.trial_id}/${String(scope.attempt)}`;
  if (!active && !agents.has(key)) {
    return;
  }
  if (!active) {
    phase = agents.get(key) ?? phase;
  }
  if (active) {
    agents.set(key, phase);
  } else {
    agents.delete(key);
  }
  controllerLogger.info({
    event: 'controller_agent_activity',
    organization_id: scope.org_id,
    execution_id: scope.execution_id,
    request_id: scope.request_id,
    trial_id: scope.trial_id,
    attempt: scope.attempt,
    phase,
    active,
  });
};

const attemptStatuses = [
  'queued',
  'preparing',
  'running',
  'finalizing',
  'completed',
  'failed',
  'stopping',
  'cancelled',
  'unknown',
];

/** Observe the loop's counts at each collection; stale counts are left out rather than reported. */
export const observeControllerLoop = (loop: ControllerLoop) => {
  const fresh = () => loop.countsHealthy && Date.now() - loop.observedAt < 30000;
  meter
    .createObservableGauge('malm.controller.attempts', {
      description: 'Execution attempts by status.',
    })
    .addCallback((result) => {
      if (fresh()) {
        for (const status of attemptStatuses) {
          result.observe(
            loop.counts
              .filter((row) => row.status === status)
              .reduce((sum, row) => sum + row.count, 0),
            { status },
          );
        }
      }
    });
  meter
    .createObservableGauge('malm.controller.active_runtime_trials', {
      description: 'Trials running in a sandbox now.',
    })
    .addCallback((result) => {
      result.observe(loop.activeTrials);
    });
  meter
    .createObservableGauge('malm.controller.active_work', {
      description: 'Trials, reviews and analyses holding a runner now.',
    })
    .addCallback((result) => {
      // A claimed attempt leaves 'queued' and stays in the counts until its slot is released.
      if (fresh()) {
        result.observe(
          loop.counts
            .filter((row) => row.status !== 'queued')
            .reduce((sum, row) => sum + row.count, 0),
          { kind: 'trial' },
        );
      }
      for (const kind of ['review', 'analysis'] as const) {
        result.observe(running.get(kind) ?? 0, { kind });
      }
    });
  meter
    .createObservableGauge('malm.controller.analysis.oldest_waiting', {
      unit: 's',
      description: 'Age of the oldest analysis waiting to start.',
    })
    .addCallback((result) => {
      if (fresh()) {
        result.observe(loop.analysisOldestWaitingSeconds);
      }
    });
};
