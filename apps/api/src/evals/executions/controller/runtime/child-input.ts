import type { ControllerRuntimeReply, ControllerProviderRuntimeReply } from '@malm/eval-contracts';
import {
  controllerSavedJudgeInvocationSchema,
  analysisExecutionSchema,
  linearObservationInvocationSchema,
} from '@malm/eval-contracts';

export type BoundedChildInput = {
  unit: string;
  directory: string;
  entry:
    | 'provider.js'
    | 'trial-capture.js'
    | 'controller-prepare.js'
    | 'controller-report.js'
    | 'controller-grade.js'
    | 'controller-judge.js'
    | 'controller-analysis-prepare.js'
    | 'controller-analysis.js'
    | 'linear-inspector.js';
  invocation: object;
  dispatch?: (line: string) => Promise<ControllerRuntimeReply | ControllerProviderRuntimeReply>;
  /** Run the entry in this controller's own container. All children are local now. */
  local?: true;
  observe?: (line: string) => void;
};

const assertAnalysisUnit = ({ entry, unit }: BoundedChildInput) => {
  const analysis = entry === 'controller-analysis.js' || entry === 'controller-analysis-prepare.js';
  if (analysis && !/^malm-analysis-[a-f0-9]{32}$/u.test(unit)) {
    throw new Error('Analysis requires its original scoped unit.');
  }
};

const isRecoveringReview = ({ entry, invocation }: BoundedChildInput) =>
  (entry === 'controller-judge.js' &&
    controllerSavedJudgeInvocationSchema.parse(invocation).recovery !== undefined) ||
  (entry === 'controller-analysis.js' &&
    analysisExecutionSchema.parse(invocation).recovery !== undefined);

const savedGradeUnit = {
  pattern: /^malm-saved-grade-[a-f0-9]{32}(?:-[a-f0-9]{32})?$/u,
  message: 'Saved grading requires its original scoped unit.',
};

/** The unit name each offline or coordinator entry must run under. */
const scopedUnits: Partial<
  Record<BoundedChildInput['entry'], { pattern: RegExp; message: string }>
> = {
  'controller-report.js': {
    pattern: /^malm-report-[a-f0-9]{32}$/u,
    message: 'Offline reporting requires its original scoped unit.',
  },
  'controller-grade.js': savedGradeUnit,
  'controller-judge.js': savedGradeUnit,
  'controller-prepare.js': {
    pattern: /^malm-preparation-[a-f0-9]{32}$/u,
    message: 'Trusted preparation requires its scoped coordinator unit.',
  },
  'linear-inspector.js': {
    pattern: /^malm-observe-[a-f0-9]{32}$/u,
    message: 'Linear observation requires its controller-minted scoped unit.',
  },
};

const assertScopedUnit = ({ entry, unit }: BoundedChildInput) => {
  const scoped = scopedUnits[entry];
  if (scoped && !scoped.pattern.test(unit)) {
    throw new Error(scoped.message);
  }
};

const assertInspectorChannels = (input: BoundedChildInput) => {
  if (input.entry === 'linear-inspector.js' && input.dispatch) {
    throw new Error('Linear observation requires its sealed single-shot child.');
  }
};

const assertLocalChannels = (input: BoundedChildInput) => {
  if (input.entry === 'provider.js' && !input.dispatch) {
    throw new Error('The provider runtime requires its controller channel.');
  }
  if (input.entry === 'trial-capture.js' && input.dispatch) {
    throw new Error('Capture requires its sealed single-shot child.');
  }
};

/** Rejects a child whose unit, invocation or channels differ from its sealed entry. */
export const assertBoundedChildInput = (input: BoundedChildInput) => {
  assertAnalysisUnit(input);
  const recovering = isRecoveringReview(input);
  assertScopedUnit(input);
  assertInspectorChannels(input);
  const observation =
    input.entry === 'linear-inspector.js'
      ? linearObservationInvocationSchema.parse(input.invocation)
      : null;
  assertLocalChannels(input);
  return { recovering, observation };
};
