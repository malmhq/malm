import { z } from 'zod';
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
      "The env entry that names the API key. The key itself comes from the organization's model secret for the agent's host, added with malm secrets add <host> --use model.",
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
  'the OpenCode Go login Malm saved with malm ai-providers add opencode-go-plan. Works with host opencode-go only.',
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
const exampleAgent =
  '{"harness": "claude", "model": "anthropic/claude-sonnet-5-6", "auth": {"kind": "claude-plan"}}';
const modelHosts = modelProviderSchema.options.map((host) => `"${host}"`).join(', ');
const modelName = z
  .string()
  .regex(/^(?!opencode-go\/)[a-z0-9][a-z0-9.-]*\/\S+$/u, {
    error:
      'Write model as lab/model, for example anthropic/claude-sonnet-5-6. opencode-go is a host, not a lab.',
    // One message: a model with no lab must not also be refused for its lab.
    abort: true,
  })
  .describe(
    'The model as lab/model, for example anthropic/claude-sonnet-5-6. The same model has the same name under every harness and host.',
  );
const lab = (model: string) => model.slice(0, model.indexOf('/'));
const labModel = (name: 'anthropic' | 'openai', harness: string) =>
  modelName.refine((model) => lab(model) === name, {
    error: `${harness} runs ${name}/... models only. Use harness "opencode" for another lab.`,
  });
const labHost = <T extends 'anthropic' | 'openai'>(host: T, harness: string) =>
  z
    // A one-value enum, so the reference keeps `harness` as the variant's only constant.
    .enum([host], {
      error: `${harness} calls host "${host}" only. Leave host out, or use harness "opencode" for another host.`,
    })
    .default(host)
    .describe(`Where the model is served: "${host}", the default.`);
const authDescription =
  'How this agent pays and signs in: an API key or a plan login. Only this field picks the credential; a saved key or plan is used only where eval.json names it.';
const claudeAgentSchema = z.strictObject({
  harness: z.literal('claude'),
  model: labModel('anthropic', 'Claude Code'),
  host: labHost('anthropic', 'Claude Code'),
  auth: claudeAuthSchema.describe(authDescription),
});
const codexAgentSchema = z.strictObject({
  harness: z.literal('codex'),
  model: labModel('openai', 'Codex'),
  host: labHost('openai', 'Codex'),
  auth: codexAuthSchema.describe(authDescription),
});
const opencodeFields = {
  harness: z.literal('opencode'),
  model: modelName,
  auth: opencodeAuthSchema.describe(authDescription),
};
const hostSchema = z.enum(modelProviderSchema.options, {
  error: `Set host to one of: ${modelHosts}.`,
});
const opencodeAgentSchema = z
  .strictObject({
    ...opencodeFields,
    host: hostSchema
      .optional()
      .describe(
        `Where the model is served: ${modelHosts}. Leave it out to call the lab's own API, when the lab is one of these.`,
      ),
  })
  .transform((agent, context) => {
    const refuse = (path: (string | number)[], message: string) => {
      context.addIssue({ code: 'custom', path, message });
      return z.NEVER;
    };
    const own = modelProviderSchema.safeParse(lab(agent.model)).data;
    const host = agent.host ?? own;
    if (!host) {
      return refuse(
        ['host'],
        `Malm has no default host for lab "${lab(agent.model)}". Set host to "opencode-go".`,
      );
    }
    if (host !== 'opencode-go' && host !== lab(agent.model)) {
      return refuse(
        ['host'],
        `Host "${host}" serves only ${host}/... models. Use host ${own ? `"${own}" or ` : ''}"opencode-go" for this model.`,
      );
    }
    if (agent.auth.kind === 'opencode-go-plan' && host !== 'opencode-go') {
      return refuse(
        ['auth', 'kind'],
        `auth.kind "opencode-go-plan" signs in to host "opencode-go" only. Set host to "opencode-go", or auth.kind to "api-key".`,
      );
    }
    return { ...agent, host };
  })
  // The stored and published shape, where host is always named.
  .pipe(z.strictObject({ ...opencodeFields, host: hostSchema }));
/** One schema for both the authored file and the stored definition. */
export const evalAgentSchema = z.discriminatedUnion(
  'harness',
  [claudeAgentSchema, codexAgentSchema, opencodeAgentSchema],
  {
    error: `Set harness to "claude", "codex" or "opencode". Write each agent as ${exampleAgent}.`,
  },
);

export type EvalAgent = z.infer<typeof evalAgentSchema>;
