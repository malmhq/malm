import type { OpenAPIV3_1 } from 'openapi-types';
import { z } from 'zod';

/** The status-keyed map of a route's response schemas. */
export const responseMapSchema = z.record(z.string(), z.unknown());

/** The parts of the generated document that `transformObject` rewrites. */
export const generatedDocumentSchema = z.looseObject({
  components: z.looseObject({
    schemas: z.record(z.string(), z.custom<OpenAPIV3_1.SchemaObject>()),
  }),
});

/** Parts shared inside one schema, which the generator collects under `__shared`. */
export const sharedSchemasSchema = z
  .object({ $defs: z.record(z.string(), z.custom<OpenAPIV3_1.SchemaObject>()) })
  .optional();

/** Component names are the export names; queries are inlined, so they never need a registry. */
export const queryRegistry = z.registry<z.core.JSONSchemaMeta>();

/** A response with no body, such as a 204. */
export const emptyResponseSchema = z.undefined();
