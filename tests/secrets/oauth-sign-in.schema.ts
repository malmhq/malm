import { z } from 'zod';

const environmentSchema = z.record(z.string(), z.string());

/** The API service's settings in `infra/compose/compose.yaml`. */
export const composeApiSchema = z
  .object({ services: z.object({ api: z.object({ environment: environmentSchema }) }) })
  .transform(({ services }) => services.api.environment);

/** A successful `--json` answer of the CLI. */
export const cliOutputSchema = z.object({ data: z.record(z.string(), z.unknown()) });

/** What these tests read from the secrets API: a saved secret, a sign-in or a refusal. */
export const secretAnswerSchema = z.object({
  id: z.string().optional(),
  authorization_url: z.string().optional(),
  status: z.string().optional(),
  error: z.object({ code: z.string() }).optional(),
});
