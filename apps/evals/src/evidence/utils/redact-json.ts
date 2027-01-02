import type { JsonValue } from '@malm/contracts';
import { EVALUATION_REDACTION_TEXT } from '../redaction.constants.ts';
import { secretReferenceSchema } from './secret-reference.schema.ts';

/** One rule decides which object keys hold credentials, wherever evidence is sanitized. */
const sensitiveKeyPattern =
  /(?:token|password|secret|api.*key|credential|private.*key|[_-]pat)$|^(?:(?:proxy-)?authorization|(?:set-)?cookie|pat)$/iu;

type JsonRedaction = {
  text: (value: string) => JsonValue;
  /** Sees every key that is written; `false` drops the entry. */
  key?: (key: string) => boolean;
};

/**
 * The value of a credential key. A reference directly inside `env` keeps its shape, and its name only
 * when that repeats the key above it, so a name can never show anything new.
 */
const redactCredential = (
  entry: { parent: string; key: string; item: JsonValue },
  redaction: JsonRedaction,
): JsonValue => {
  const reference = secretReferenceSchema.safeParse(entry.item);
  if (entry.parent !== 'env' || !reference.success) {
    return EVALUATION_REDACTION_TEXT;
  }
  const keep = (name: string, repeated: string) =>
    name === repeated && redaction.text(name) === name ? name : EVALUATION_REDACTION_TEXT;
  return 'secret' in reference.data
    ? { secret: keep(reference.data.secret, entry.key.toLowerCase().replaceAll('_', '-')) }
    : { kind: 'env', from_env: keep(reference.data.from_env, entry.key) };
};

/** Redact every string, and everything below a credential key. `parent` is the key `value` stands under. */
export const redactJson = (value: JsonValue, redaction: JsonRedaction, parent = ''): JsonValue => {
  if (typeof value === 'string') {
    return redaction.text(value);
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactJson(item, redaction));
  }
  if (value === null || typeof value !== 'object') {
    return value;
  }
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => redaction.key?.(key) ?? true)
      .map(([key, item]) => [
        key,
        sensitiveKeyPattern.test(key)
          ? redactCredential({ parent, key, item }, redaction)
          : redactJson(item, redaction, key),
      ]),
  );
};
