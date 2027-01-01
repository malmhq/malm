import { z } from 'zod';

/** Words, and short mixed ones such as `e2b` or `v2`. A longer mix of letters and digits may be a real value. */
const word = '(?:[a-z]{1,20}|[a-z0-9]{1,4})';
const envWord = word.toUpperCase();

/**
 * An env entry that only names where a credential lives, as eval.json writes it:
 * `{"kind":"env","from_env":"API_KEY"}` or `{"secret":"my-key"}`. An extra field, or a name that
 * could be a value, is not a reference.
 */
export const secretReferenceSchema = z.union([
  z.strictObject({
    secret: z
      .string()
      .regex(new RegExp(`^(?!(?:sk|pk|rk)-)(?=[a-z])${word}(?:-${word}){0,7}$`, 'u')),
  }),
  z.strictObject({
    kind: z.literal('env'),
    from_env: z.string().regex(new RegExp(`^(?=[A-Z])${envWord}(?:_${envWord}){1,7}$`, 'u')),
  }),
]);
