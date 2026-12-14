import { z } from 'zod';

/** What the provider helper prints on success: the install log or the fetched commit. */
export const providerPreparationReplySchema = z.object({
  log: z.string().optional(),
  revision: z.string().optional(),
});

/** The helper's last stderr line when it fails. */
export const providerPreparationFailureSchema = z.object({ error: z.string() });
