import { z } from 'zod';

export const queryShapeSchema = z.object({
  properties: z.record(z.string(), z.json()).default({}),
  required: z.array(z.string()).default([]),
});

/** Generated component schemas, each one a JSON object. */
export const generatedSchemasSchema = z.record(z.string(), z.record(z.string(), z.json()));

/** Names the schemas that become OpenAPI components. */
export const componentRegistry = () => z.registry<{ id: string }>();
