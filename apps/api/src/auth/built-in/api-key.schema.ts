import { z } from 'zod';
import { tryParseJson } from '@malm/contracts';

/** The one create field the request hook inspects before the plugin parses the body. */
export const apiKeyCreateBodySchema = z.object({ prefix: z.unknown().optional() });

/** `auth.apikey.metadata`; keys made before the creator was recorded hold none. */
export const apiKeyMetadataColumnSchema = z
  .string()
  .transform((value) => tryParseJson(value))
  .pipe(z.object({ created_by: z.string() }));
