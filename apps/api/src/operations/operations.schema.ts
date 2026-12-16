import { z } from 'zod';

/** The loopback port each process serves /health/ready on. */
export const readinessPorts = { api: 3101, controller: 3116, publisher: 3117 } as const;

export const readinessModeSchema = z.enum(['api', 'controller', 'publisher']);
