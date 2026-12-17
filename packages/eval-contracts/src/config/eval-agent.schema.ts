import { z } from 'zod';
import { text } from './eval-source.schema.ts';
import { modelProviderSchema } from '../platform/model/route.schema.ts';

export const envName = z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/u);
/** How a saved execution authenticated; plan sessions stay separate from billed API keys. */
export const evalAuthMethodSchema = z.enum([
  'api-key',
  'chatgpt-plan',
  'claude-plan',
  'opencode-go-plan',
]);
export type EvalAuthMethod = z.infer<typeof evalAuthMethodSchema>;
const apiKeyAuthSchema = z
  .strictObject({
    kind: z.literal('api-key'),
    key_env: envName.describe(
      "The env entry that names the API key. The key itself comes from the organization's model secret for the model's provider, added with malm secrets add <provider> --use model.",
    ),
  })
  .describe('Pay with an API key.');
const planAuthSchema = <T extends 'claude-plan' | 'chatgpt-plan' | 'opencode-go-plan'>(
  plan: T,
  how: string,
) => z.strictObject({ kind: z.literal(plan) }).describe(`Pay with a plan login: ${how}`);
const claudePlanAuthSchema = planAuthSchema(
  'claude-plan',
  'the Claude plan saved with malm ai-providers add claude-plan.',
);
const chatgptPlanAuthSchema = planAuthSchema(
  'chatgpt-plan',
  'the ChatGPT plan saved with malm ai-providers add chatgpt-plan.',
);
const opencodeGoPlanAuthSchema = planAuthSchema(
  'opencode-go-plan',
  'the OpenCode Go login Malm saved with malm ai-providers add opencode-go-plan. The model must be opencode-go/...',
);
const claudeAuthSchema = z.discriminatedUnion('kind', [apiKeyAuthSchema, claudePlanAuthSchema], {
  error: 'Set auth.kind to "api-key" or "claude-plan" for a Claude Code agent.',
});
const codexAuthSchema = z.discriminatedUnion('kind', [apiKeyAuthSchema, chatgptPlanAuthSchema], {
  error: 'Set auth.kind to "api-key" or "chatgpt-plan" for a Codex agent.',
});
const opencodeAuthSchema = z.discriminatedUnion(
  'kind',
  [apiKeyAuthSchema, opencodeGoPlanAuthSchema],
  {
    error: 'Set auth.kind to "api-key" or "opencode-go-plan" for an OpenCode agent.',
  },
);
const opencodeModel = z
  .string()
  .regex(
    new RegExp(`^(${modelProviderSchema.options.join('|')})/\\S+$`, 'u'),
    `Use provider/model for OpenCode, with a provider from: ${modelProviderSchema.options.join(', ')}.`,
  )
  .describe(
    `OpenCode provider/model identifier. The provider must be one of: ${modelProviderSchema.options.join(', ')}. Name the API key variable in env; the key comes from the organization's model secret.`,
  );
const authDescription =
  'How this agent is paid for: an API key or a plan login. Only this field picks the credential; a saved key or plan is used only where eval.json names it.';
const claudeAgentSchema = z.strictObject({
  kind: z.literal('claude'),
  model: text,
  auth: claudeAuthSchema.describe(authDescription),
});
const codexAgentSchema = z.strictObject({
  kind: z.literal('codex'),
  model: text,
  auth: codexAuthSchema.describe(authDescription),
});
const opencodeAgentSchema = z
  .strictObject({
    kind: z.literal('opencode'),
    model: opencodeModel,
    auth: opencodeAuthSchema.describe(authDescription),
  })
  .refine(
    (agent) => agent.auth.kind !== 'opencode-go-plan' || agent.model.startsWith('opencode-go/'),
    {
      path: ['model'],
      error: 'An OpenCode agent with auth "opencode-go-plan" must use an opencode-go/... model.',
    },
  );
/** One schema for both the authored file and the stored definition. */
export const evalAgentSchema = z.discriminatedUnion(
  'kind',
  [claudeAgentSchema, codexAgentSchema, opencodeAgentSchema],
  { error: 'Choose kind "claude", "codex" or "opencode".' },
);

export type EvalAgent = z.infer<typeof evalAgentSchema>;
