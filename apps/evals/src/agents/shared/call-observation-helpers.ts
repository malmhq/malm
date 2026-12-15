import { parseJson } from '@malm/contracts';
import { recordedOutputSchema, type CallObservations } from './call-observation-helpers.schema.ts';

export type { CallObservations, TaskTrajectory } from './call-observation-helpers.schema.ts';

export const parseRecordedOutput = (text: string | undefined) => {
  if (text === undefined) {
    return { output: null, text_output: null, json_valid: null, output_complete: false };
  }
  if (/tokens truncated|output truncated|output has been truncated/iu.test(text)) {
    return { output: null, text_output: null, json_valid: null, output_complete: false };
  }
  try {
    return {
      output: recordedOutputSchema.parse(parseJson(text)),
      text_output: text,
      json_valid: true,
      output_complete: true,
    };
  } catch {
    return { output: text, text_output: text, json_valid: false, output_complete: true };
  }
};

/** Carry a step's timestamp onto its call record only when the step has one. */
export const timestampOf = (step: { timestamp?: string | undefined }) =>
  step.timestamp ? { timestamp: step.timestamp } : {};

export const emptyCallObservations = (): CallObservations => ({
  shell: [],
  cli: [],
  mcp: [],
  call_coverage: 'partial',
  limitations: [
    'Coverage applies to calls retained in agent history; activity omitted from that history cannot be detected.',
  ],
});
