import { expect, test } from 'vitest';
import { controllerChildPodRoute } from './child.ts';
import { assertBoundedChildInput } from './child-input.ts';
import type { BoundedChildInput } from './child-input.ts';
import { localChildEnvironment, localChildFraming } from './child-local.ts';
import { controllerConfig, providerControllerConfig } from '../config.fixture.ts';

const localEntries: { entry: BoundedChildInput['entry']; unit: string }[] = [
  { entry: 'controller-analysis.js', unit: 'malm-analysis-' + 'b'.repeat(32) },
  { entry: 'controller-analysis-prepare.js', unit: 'malm-analysis-' + 'c'.repeat(32) },
  { entry: 'trial-capture.js', unit: 'malm-capture-' + 'd'.repeat(32) },
  { entry: 'controller-prepare.js', unit: 'malm-preparation-' + 'e'.repeat(32) },
];

test('a local review or analysis child reads one invocation and prints plain JSON', () => {
  for (const { entry } of localEntries) {
    expect(localChildFraming(entry), entry).toStrictEqual({ pod: true, singleShot: true });
  }
  expect(localChildFraming('provider.js')).toStrictEqual({ pod: false, singleShot: false });
});

test('a local provider child starts Harbor from the interpreter the controller pins', () => {
  const config = providerControllerConfig({
    CONTROLLER_PYTHON: '/opt/malm/runtime/harbor-0.22.0/.venv/bin/python',
  });
  expect(localChildEnvironment(config, 'provider.js')).toStrictEqual({
    CONTROLLER_PYTHON: '/opt/malm/runtime/harbor-0.22.0/.venv/bin/python',
  });
  expect(localChildEnvironment(controllerConfig(), 'controller-prepare.js')).toStrictEqual({
    MALM_HOME: '/var/lib/malm-controller/local-preparation',
  });
  expect(localChildEnvironment(controllerConfig(), 'controller-analysis.js')).toBeUndefined();
});

test('a local child accepts the sealed review and analysis entries without a reviewer sandbox', () => {
  for (const { entry, unit } of localEntries) {
    expect(() =>
      assertBoundedChildInput({
        unit,
        directory: '/controller/runtime',
        entry,
        invocation: {},
        local: true,
      }),
    ).not.toThrow();
  }
  expect(() =>
    assertBoundedChildInput({
      unit: localEntries[0]?.unit ?? '',
      directory: '/controller/runtime',
      entry: 'controller-analysis.js',
      invocation: {},
      local: true,
      reviewer: { name: 'reviewer-a', node: 'node-1' },
    }),
  ).toThrow('without a reviewer sandbox');
  // Pod-only entries stay refused even when a caller marks them local.
  expect(() =>
    assertBoundedChildInput({
      unit: 'malm-report-' + 'f'.repeat(32),
      directory: '/controller/runtime',
      entry: 'controller-report.js',
      invocation: {},
      local: true,
    }),
  ).toThrow('without a reviewer sandbox');
});

test('pod mode routes only the admitted kinds to pods', () => {
  const routes: Array<[string, boolean, string | undefined]> = [
    ['controller-report.js', false, 'offline'],
    ['controller-grade.js', false, 'offline'],
    ['controller-analysis-prepare.js', false, 'offline'],
    ['controller-judge.js', true, 'offline'],
    ['controller-analysis.js', true, 'offline'],
    ['controller-judge.js', false, 'online'],
    ['controller-analysis.js', false, 'online'],
    ['linear-inspector.js', false, 'inspector'],
    ['kubernetes.js', false, undefined],
    ['trial-capture.js', false, undefined],
    ['controller-prepare.js', false, 'preparation'],
    ['registry.py', false, undefined],
  ];
  for (const [entry, recovering, profile] of routes) {
    expect(
      controllerChildPodRoute({ entry, recovering })?.profile,
      entry + '/' + String(recovering),
    ).toBe(profile);
  }
});
