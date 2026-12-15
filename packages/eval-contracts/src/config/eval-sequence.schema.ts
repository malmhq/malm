import { z } from 'zod';
import { text } from './eval-source.schema.ts';

export const sequenceRequirementSchema = z
  .object({
    id: text,
    description: text.optional(),
    kind: z.literal('sequence'),
    steps: z
      .array(text)
      .min(2)
      .describe(
        'Distinct CLI, MCP or tool requirement IDs in expected order. Passing calls must complete before the next starts; unrelated calls and retries are allowed.',
      ),
  })
  .strict();

export const sequenceTargetSchema = z.object({
  id: z.string(),
  kind: z.string(),
  expect: z.record(z.string(), z.unknown()).optional(),
});
export type SequenceTarget = z.infer<typeof sequenceTargetSchema>;

const addStepIssue = (
  site: { context: z.RefinementCtx; index: number },
  step: number,
  message: string,
): void => {
  site.context.addIssue({ code: 'custom', path: [site.index, 'steps', step], message });
};

const isCallTarget = (target: SequenceTarget | undefined): boolean =>
  target !== undefined && ['cli', 'mcp', 'tool'].includes(target.kind);

const expectsFailure = (target: SequenceTarget | undefined): boolean => {
  if (!target) {
    return false;
  }
  if (target.kind === 'cli') {
    const exitCode = target.expect?.['exit_code'];
    return typeof exitCode === 'number' && exitCode !== 0;
  }
  return (target.kind === 'mcp' || target.kind === 'tool') && target.expect?.['success'] === false;
};

export const validateCallSequence = (
  sequence: z.infer<typeof sequenceRequirementSchema>,
  requirements: readonly SequenceTarget[],
  site: { context: z.RefinementCtx; index: number },
): void => {
  const seen = new Set<string>();
  sequence.steps.forEach((id, step) => {
    const target = requirements.find((entry) => entry.id === id);
    if (seen.has(id) || !isCallTarget(target)) {
      addStepIssue(
        site,
        step,
        `Sequence step "${id}" must reference a distinct CLI, MCP or tool requirement in this scenario.`,
      );
    }
    if (expectsFailure(target)) {
      addStepIssue(
        site,
        step,
        `Sequence step "${id}" must expect a successful call, not a nonzero exit or tool error.`,
      );
    }
    seen.add(id);
  });
};
