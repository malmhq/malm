import type { ControllerScope } from '@malm/eval-contracts';
import { createTelemetry } from '../../../observability/telemetry.ts';
import { controllerLogger } from '../../../observability/logger.ts';

export const controllerTelemetry = createTelemetry({ serviceName: 'malm-execution-controller' });
type Phase =
  'runtime' | 'stop' | 'capture_queue' | 'collection' | 'upload' | 'verification' | 'release';
const bounds = [0.1, 0.5, 1, 5, 10, 30, 60, 120, 300, 900];
const phases = new Map<string, { count: number; sum: number; buckets: number[] }>();
const agents = new Map<string, 'task' | 'debrief'>();

export const observeControllerPhase = (
  phase: Phase,
  seconds: number,
  {
    scope,
    outcome = 'completed',
  }: { scope?: ControllerScope | undefined; outcome?: 'completed' | 'failed' } = {},
) => {
  const key = `phase="${phase}",outcome="${outcome}"`;
  const value = phases.get(key) ?? { count: 0, sum: 0, buckets: bounds.map(() => 0) };
  value.count++;
  value.sum += seconds;
  bounds.forEach((bound, index) => {
    if (seconds <= bound) {
      value.buckets[index] = (value.buckets[index] ?? 0) + 1;
    }
  });
  phases.set(key, value);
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

export const measureControllerPhase = async <T>(
  phase: Phase,
  work: () => Promise<T>,
  scope?: ControllerScope,
) => {
  const started = performance.now();
  try {
    const result = await work();
    observeControllerPhase(phase, (performance.now() - started) / 1000, { scope });
    return result;
  } catch (error) {
    observeControllerPhase(phase, (performance.now() - started) / 1000, {
      scope,
      outcome: 'failed',
    });
    throw error;
  }
};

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

export const controllerMetrics = () =>
  [
    '# TYPE malm_controller_phase_duration_seconds histogram',
    ...[...phases].flatMap(([labels, value]) => [
      ...bounds.map(
        (bound, index) =>
          `malm_controller_phase_duration_seconds_bucket{${labels},le="${String(bound)}"} ${String(value.buckets[index])}`,
      ),
      `malm_controller_phase_duration_seconds_bucket{${labels},le="+Inf"} ${String(value.count)}`,
      `malm_controller_phase_duration_seconds_count{${labels}} ${String(value.count)}`,
      `malm_controller_phase_duration_seconds_sum{${labels}} ${String(value.sum)}`,
    ]),
    controllerTelemetry.operations.metrics(),
  ].join('\n') + '\n';
