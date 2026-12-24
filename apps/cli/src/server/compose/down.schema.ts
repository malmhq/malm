import { z } from 'zod';

/** What `down` reads from `docker inspect` to tell its own run containers from another server's. */
export const executionContainersSchema = z.array(
  z.object({
    Id: z.string(),
    Config: z.object({
      Labels: z
        .record(z.string(), z.string())
        .nullable()
        .transform((labels) => labels ?? {}),
    }),
    Mounts: z.array(z.object({ Source: z.string().optional() })),
    NetworkSettings: z.object({ Networks: z.record(z.string(), z.unknown()) }),
  }),
);

export type ExecutionContainer = z.infer<typeof executionContainersSchema>[number];
