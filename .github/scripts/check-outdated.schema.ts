import { z } from 'zod';

// `pnpm outdated -r --format json`: one entry per package name.
export const outdatedSchema = z.record(z.string(), z.object({ current: z.string().optional() }));
// Registry document: publish time of every version.
export const registryTimesSchema = z.object({ time: z.record(z.string(), z.string()) });
