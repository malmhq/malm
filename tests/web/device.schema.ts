import { z } from 'zod';

export const deviceCodeSchema = z.object({ device_code: z.string(), user_code: z.string() });
export const tokenSchema = z.object({ access_token: z.string() });
