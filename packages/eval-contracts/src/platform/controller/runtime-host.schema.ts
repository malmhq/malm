import { z } from 'zod';

/** The unit a never-started attempt's no-start proof names, observed absent. */
export const controllerNoStartHostSchema = z
  .object({
    unit: z.string().regex(/^malm-trial-[a-f0-9]{32}$/u),
    observed_at: z.iso.datetime(),
  })
  .strict();

/** The unit names a controller-local child can run: general children and the inspector. */
export const controllerChildUnitSchema = z
  .string()
  .regex(/^malm-(?:report|saved-grade|analysis|observe)-[a-f0-9]{32}(?:-[a-f0-9]{32})?$/u);

/**
 * The child ran inside the controller's own container, so its process cannot outlive
 * that container. `children_absent` is the controller's own record that no live child
 * remains for the unit in this process.
 */
export const controllerLocalChildHostSchema = z
  .object({
    kind: z.literal('local'),
    protocol: z.literal('controller_local_child_v1'),
    unit: controllerChildUnitSchema,
    children_absent: z.literal(true),
    observed_at: z.iso.datetime(),
  })
  .strict();
