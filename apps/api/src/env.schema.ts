import { z } from 'zod';
import { parseJson } from '@malm/contracts';

/** An unset setting may arrive from Compose as an empty string; empty means absent. */
export const blankIsUnset = <Schema extends z.ZodType>(schema: Schema) =>
  z.preprocess((value) => (value === '' ? undefined : value), schema.optional());

/** A setting that carries JSON; text that is not JSON reaches `schema` unchanged so it reports the error. */
export const jsonEnv = <Schema extends z.ZodType>(schema: Schema) =>
  z.preprocess((value) => {
    if (typeof value !== 'string') {
      return value;
    }
    try {
      return parseJson(value);
    } catch {
      return value;
    }
  }, schema);

/**
 * The most connections one pool opens; blank means the default of 8. Two is the floor: the
 * controller pins one connection for its advisory lock for its whole life and still needs another.
 */
export const databasePoolSize = z.preprocess(
  (value) => (value === '' ? undefined : value),
  z.coerce.number().int().min(2).max(100).default(8),
);
