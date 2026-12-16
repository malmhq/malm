import { z } from 'zod';

/** What the fake reads from an Anthropic `/v1/messages` request; everything else is ignored. */
export const blockSchema = z.looseObject({ type: z.string(), text: z.string().optional() });
export const messageSchema = z.looseObject({
  role: z.string(),
  content: z.union([z.string(), z.array(blockSchema)]),
});
export const bodySchema = z.looseObject({
  model: z.string().optional(),
  stream: z.boolean().optional(),
  tools: z.array(z.looseObject({ name: z.string() })).optional(),
  messages: z.array(messageSchema).default([]),
});

/** The JSON input of one scripted tool call. */
export const toolInputSchema = z.record(z.string(), z.unknown());
