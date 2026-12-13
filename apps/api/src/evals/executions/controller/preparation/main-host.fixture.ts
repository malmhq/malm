import { vi, type Mock } from 'vitest';
import type { reportControllerError } from '../diagnostics.ts';
import type {
  commitLocalControllerPreparation,
  failControllerPreparation,
} from '../actions/preparation.ts';

type Result = { code: number | null; stdout: string; stderr: string };

/** The preparation's host boundaries; each test file mocks these modules with these doubles. */
export const host: Record<
  | 'readWork'
  | 'renew'
  | 'uncertain'
  | 'pinnedRuntime'
  | 'saveFact'
  | 'credentials'
  | 'mkdir'
  | 'lstat'
  | 'stage',
  Mock
> & {
  runChild: Mock<(...args: unknown[]) => Promise<Result>>;
  optionalFact: Mock<(path: string) => Promise<unknown>>;
  reportError: Mock<typeof reportControllerError>;
  fail: Mock<typeof failControllerPreparation>;
  commitLocal: Mock<typeof commitLocalControllerPreparation>;
} = {
  readWork: vi.fn(),
  renew: vi.fn(),
  uncertain: vi.fn(),
  fail: vi.fn<typeof failControllerPreparation>(),
  commitLocal: vi.fn<typeof commitLocalControllerPreparation>(),
  pinnedRuntime: vi.fn(),
  runChild: vi.fn<(...args: unknown[]) => Promise<Result>>(),
  optionalFact: vi.fn<(path: string) => Promise<unknown>>(),
  saveFact: vi.fn(),
  credentials: vi.fn(),
  mkdir: vi.fn(),
  lstat: vi.fn(),
  stage: vi.fn(),
  reportError: vi.fn<typeof reportControllerError>(),
};

export const ownershipDouble = () => ({
  readControllerActionWork: host.readWork,
  renewControllerAction: host.renew,
  markControllerActionUncertain: host.uncertain,
});

export const preparationDouble = () => ({
  failControllerPreparation: host.fail,
  commitLocalControllerPreparation: host.commitLocal,
});

export const registryDouble = () => ({
  runBoundedChild: (runtime: unknown, input: object, signal: AbortSignal) =>
    host.runChild(runtime, input, signal),
});

export const stateDouble = () => ({
  optionalControllerFact: host.optionalFact,
  saveControllerFact: host.saveFact,
});

export const inputsDouble = () => ({
  controllerExecutionRoot: () =>
    '/var/lib/malm/work/orgs/10000000-0000-4000-8000-000000000001/evaluations/10000000-0000-4000-8000-000000000002/executions/10000000-0000-4000-8000-000000000003',
  stageControllerInputs: host.stage,
});
