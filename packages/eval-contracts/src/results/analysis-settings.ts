import { sha256 } from '@malm/contracts';
import { z } from 'zod';
import type { EvalAgent } from '../config/eval-config.schema.ts';
import { codexVersion, claudeVersion, opencodeVersion } from '../config/agent-versions.ts';
import { analystPrompt } from './analysis-prompt.ts';
import { analystResponseSchema } from './evaluation-analysis.schema.ts';

/** API and runtime fingerprint the same prompt, response contract and pinned client. */
export const analystSettings = (
  reviewer: Pick<EvalAgent, 'kind' | 'model'>,
  reasoningEffort: 'high' | null = null,
) => {
  const schema = z.toJSONSchema(analystResponseSchema, { target: 'draft-7' });
  return {
    prompt: analystPrompt,
    schema,
    sha256: sha256(
      new TextEncoder().encode(
        JSON.stringify({
          prompt: analystPrompt,
          schema,
          reviewer: { kind: reviewer.kind, model: reviewer.model },
          reasoning_effort: reasoningEffort,
          client: { codex: codexVersion, claude: claudeVersion, opencode: opencodeVersion }[
            reviewer.kind
          ],
        }),
      ),
    ),
  };
};
