import { z } from 'zod';

const configSchema = z.object({ apiAddress: z.string().min(1) });

// Reads config.json for the API address. Missing file or address means the same origin.
export const loadApiAddress = async (): Promise<string> => {
  const response = await fetch('/config.json').catch(() => undefined);
  if (response?.ok !== true) {
    return window.location.origin;
  }
  const config = configSchema.safeParse(await response.json().catch(() => undefined));
  return config.success ? config.data.apiAddress : window.location.origin;
};
