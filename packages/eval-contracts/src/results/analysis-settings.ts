import { sha256 } from '@malm/contracts';
import { z } from 'zod';
import type { EvalAgent } from '../config/eval-config.schema.ts';
import { codexVersion, claudeVersion, opencodeVersion } from '../config/agent-versions.ts';
import { harnessModel } from '../platform/model/route.ts';
import { analystPrompt } from './analysis-prompt.ts';
import { analystResponseSchema } from './evaluation-analysis.schema.ts';

/**
 * OpenAI refuses a schema unless every property is required, so an optional one becomes
 * required and nullable. `finalizeAnalysis` drops those nulls from the reply.
 */
const requireEveryProperty = ({ jsonSchema }: { jsonSchema: z.core.JSONSchema.BaseSchema }) => {
  const { properties, required = [] } = jsonSchema;
  if (!properties) {
    return;
  }
  for (const [key, property] of Object.entries(properties)) {
    if (!required.includes(key) && typeof property === 'object') {
      properties[key] = { anyOf: [property, { type: 'null' }] };
    }
  }
  jsonSchema.required = Object.keys(properties);
};

/** API and runtime fingerprint the same prompt, response contract and pinned client. */
export const analystSettings = (
  reviewer: { harness: EvalAgent['harness']; model: string; host: string },
  reasoningEffort: 'high' | null = null,
) => {
  // Only Codex gets the strict form: other agents keep the schema their saved analyses were hashed with.
  const schema = z.toJSONSchema(analystResponseSchema, {
    target: 'draft-7',
    ...(reviewer.harness === 'codex' ? { override: requireEveryProperty } : {}),
  });
  return {
    prompt: analystPrompt,
    schema,
    sha256: sha256(
      new TextEncoder().encode(
        JSON.stringify({
          prompt: analystPrompt,
          schema,
          // Saved analyses were hashed under these names, with the harness's model string.
          reviewer: { kind: reviewer.harness, model: harnessModel(reviewer) },
          reasoning_effort: reasoningEffort,
          client: { codex: codexVersion, claude: claudeVersion, opencode: opencodeVersion }[
            reviewer.harness
          ],
        }),
      ),
    ),
  };
};
