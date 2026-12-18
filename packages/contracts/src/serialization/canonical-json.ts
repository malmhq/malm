import { sha256 as nobleSha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import canonicalizePackage from 'canonicalize';
import type { z } from 'zod';
import { ApiError } from '../platform/api-error.ts';
import type { canonicalJsonSchema, runtimeValueSchema } from './canonical-json.schema.ts';
import {
  canonicalizerSchema,
  unknownListSchema,
  unknownRecordSchema,
  jsonInputSchema,
  jsonObjectSchema,
  jsonValueSchema,
  unpairedSurrogateMessage,
} from './canonical-json.schema.ts';

export type JsonValue = z.infer<typeof jsonValueSchema>;
export type JsonInput = z.infer<typeof jsonInputSchema>;
export type RuntimeValue = z.infer<typeof runtimeValueSchema>;
export type JsonObject = z.infer<typeof jsonObjectSchema>;
export type CanonicalJson = z.infer<typeof canonicalJsonSchema>;

/** Type guard for a plain JSON object, not an array or class instance. */
export function isJsonObject(value: RuntimeValue): value is JsonObject {
  return jsonObjectSchema.safeParse(value).success;
}

function serializeCanonicalJson(value: JsonValue): string | undefined {
  return canonicalizerSchema.parse(canonicalizePackage)(value);
}

/** Names the field when serialization failed on an unpaired surrogate. */
function rejectIllFormedUnicode(value: JsonValue): void {
  const message = unpairedSurrogateMessage(value);
  if (message !== null) {
    throw new ApiError({ status: 400, code: 'INVALID_UNICODE_STRING', message });
  }
}

/**
 * RFC 8785 bytes plus their SHA-256. Throws ApiError 400 `INVALID_UNICODE_STRING`
 * on unpaired surrogates; non-JSON input fails validation with a ZodError.
 */
export function canonicalJson(value: JsonValue): CanonicalJson {
  let serialized: string | undefined;
  try {
    serialized = serializeCanonicalJson(value);
  } catch (error) {
    // Validate only on failure, so hashing well-formed values costs no extra pass.
    rejectIllFormedUnicode(value);
    throw error;
  }
  if (serialized === undefined) {
    throw new TypeError('Value is not valid I-JSON');
  }

  const bytes = new TextEncoder().encode(serialized);
  return { bytes, hash: sha256(bytes) };
}

function sameList(left: unknown, right: unknown): boolean | undefined {
  const leftList = unknownListSchema.safeParse(left);
  const rightList = unknownListSchema.safeParse(right);
  if (!leftList.success && !rightList.success) {
    return undefined;
  }
  return (
    leftList.success &&
    rightList.success &&
    leftList.data.length === rightList.data.length &&
    leftList.data.every((item, index) => sameJson(item, rightList.data[index]))
  );
}

function sameRecord(left: unknown, right: unknown): boolean {
  const leftRecord = unknownRecordSchema.safeParse(left);
  const rightRecord = unknownRecordSchema.safeParse(right);
  return (
    leftRecord.success &&
    rightRecord.success &&
    Object.keys(leftRecord.data).length === Object.keys(rightRecord.data).length &&
    Object.entries(leftRecord.data).every(
      ([key, value]) =>
        Object.hasOwn(rightRecord.data, key) && sameJson(value, rightRecord.data[key]),
    )
  );
}

/** Whether two values are deeply equal, like `isDeepStrictEqual`: key order is ignored, `{a: undefined}` differs from `{}`, arrays differ from objects. */
export function sameJson(left: unknown, right: unknown): boolean {
  return Object.is(left, right) || (sameList(left, right) ?? sameRecord(left, right));
}

/** Lowercase hex SHA-256 of the given bytes. */
export function sha256(bytes: Uint8Array): string {
  return bytesToHex(nobleSha256(bytes));
}

/** Parse text as JSON, rejecting anything that is not a JSON value. */
export function parseJson(source: string): JsonValue {
  return jsonValueSchema.parse(JSON.parse(source));
}

/** Like `parseJson`, but returns `undefined` for text that is not a JSON value. */
export function tryParseJson(source: string): JsonValue | undefined {
  try {
    return parseJson(source);
  } catch {
    return undefined;
  }
}

/** Names a rejected object by its constructor without echoing its contents. */
function javascriptTypeName(value: object): string {
  const constructorValue: unknown = value.constructor;
  if (
    typeof constructorValue === 'function' &&
    typeof constructorValue.name === 'string' &&
    constructorValue.name !== ''
  ) {
    return constructorValue.name;
  }
  return 'object';
}

/**
 * Copy a loose value into JSON for canonicalization. Drops `undefined` object
 * entries. Throws TypeError, naming the JavaScript type but never echoing the
 * value, for anything JSON cannot represent: `undefined` at the top level or in
 * an array, non-finite numbers, bigint, symbol, function, and objects that are not
 * plain (`Object.prototype` or null prototype), which covers Date, Map, Set,
 * typed arrays, Buffer and class instances.
 */
export function toJsonValue(value: JsonInput): JsonValue {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') {
    return value;
  }
  if (typeof value === 'number') {
    return finiteNumber(value);
  }
  assertRepresentable(value);
  if (Array.isArray(value)) {
    return value.map((item) => toJsonValue(jsonInputSchema.parse(item)));
  }
  if (value === undefined) {
    throw new TypeError('Value is not valid JSON');
  }
  return plainObjectToJson(value);
}

function assertRepresentable(value: JsonInput): void {
  if (typeof value === 'bigint' || typeof value === 'symbol' || typeof value === 'function') {
    throw new TypeError(`Value of type ${typeof value} is not valid JSON`);
  }
}

function finiteNumber(value: number): number {
  if (!Number.isFinite(value)) {
    throw new TypeError('Value of type number is not valid JSON: expected a finite number');
  }
  return value;
}

function plainObjectToJson(value: object): JsonValue {
  if (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) {
    throw new TypeError(
      `Value of type ${javascriptTypeName(value)} is not valid JSON: expected a plain object`,
    );
  }
  const result: { [key: string]: JsonValue } = {};
  for (const [key, nested] of Object.entries(value)) {
    if (nested !== undefined) {
      result[key] = toJsonValue(jsonInputSchema.parse(nested));
    }
  }
  return result;
}
