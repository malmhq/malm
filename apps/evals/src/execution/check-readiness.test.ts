import { expect, test, vi } from 'vitest';
import { harborPython } from './check-readiness.ts';

test('the runtime interpreter is the one the controller image pins', () => {
  vi.stubEnv('CONTROLLER_PYTHON', '/opt/malm/runtime/harbor-0.22.0/.venv/bin/python');
  vi.stubEnv('MALM_HOME', '/tmp/controller-home');
  try {
    expect(harborPython()).toBe('/opt/malm/runtime/harbor-0.22.0/.venv/bin/python');
  } finally {
    vi.unstubAllEnvs();
  }
});

test('a host install reads the runtime the person installed under MALM_HOME', () => {
  vi.stubEnv('MALM_HOME', '/home/person/.malm');
  try {
    delete process.env['CONTROLLER_PYTHON'];
    expect(harborPython()).toBe('/home/person/.malm/runtime/harbor-0.22.0/.venv/bin/python');
  } finally {
    vi.unstubAllEnvs();
  }
});
