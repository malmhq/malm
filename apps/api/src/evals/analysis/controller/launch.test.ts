import { expect, test } from 'vitest';
import { analystChildInput, analystRoute, analysisPlanRefused } from './route.ts';

/**
 * Where one analyst runs. A Kubernetes organization places a reviewer sandbox; every
 * other sandbox choice starts the analyst in the controller's own container.
 */

const target = {
  unit: 'malm-analysis-' + 'a'.repeat(32),
  directory: '/controller/analyses/' + 'a'.repeat(32) + '/runtime',
};
const invocation = { protocol: 'analysis_execute_v1' };
const reviewer = { name: 'analyst-a', node: 'node-1' };

test('a Docker or provider organization starts the analyst as a controller-local child', () => {
  expect(analystRoute('local', null)).toBe('local');
  expect(analystChildInput(target, { invocation, route: 'local' })).toStrictEqual({
    ...target,
    entry: 'controller-analysis.js',
    invocation,
    local: true,
  });
});

test('a Kubernetes organization places the analyst in its reviewer sandbox', () => {
  expect(analystRoute('kubernetes', { launch_requested: false })).toBe('placed');
  expect(analystChildInput(target, { invocation, route: 'placed', reviewer })).toStrictEqual({
    ...target,
    entry: 'controller-analysis.js',
    invocation,
    diskMiB: 384,
    reviewer,
  });
});

test('a launched analyst resumes offline from its captured output', () => {
  expect(analystRoute('kubernetes', { launch_requested: true })).toBe('recovery');
  expect(analystChildInput(target, { invocation, route: 'recovery' })).toStrictEqual({
    ...target,
    entry: 'controller-analysis.js',
    invocation,
    diskMiB: 384,
  });
});

test('a plan analyst is refused on a Docker or provider sandbox before launch', () => {
  expect(analysisPlanRefused('local', true)).toBe(true);
  expect(analysisPlanRefused('local', false)).toBe(false);
  expect(analysisPlanRefused('placed', true)).toBe(false);
  expect(analysisPlanRefused('recovery', true)).toBe(false);
});
