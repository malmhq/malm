import { z } from 'zod';
import { sha256Schema } from '../inputs.schema.ts';

export const containerIdentitySchema = sha256Schema;
export const containerImageIdSchema = z.string().regex(/^sha256:[a-f0-9]{64}$/u);
