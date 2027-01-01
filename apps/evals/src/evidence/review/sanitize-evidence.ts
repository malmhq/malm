import { extname } from 'node:path';
import { parseJson, secretValueForms, type JsonValue } from '@malm/contracts';
import {
  keepsReference,
  sensitiveKeyPattern,
  type createDiagnosticRedactor,
} from '../utils/diagnostic-redactor.ts';
import type { ReviewEvidenceSource } from '@malm/eval-contracts';

export const maximumBodyBytes = 64 * 1024 * 1024;
export const maximumTotalBytes = 512 * 1024 * 1024;
export const maximumSources = 10000;

type Redactor = ReturnType<typeof createDiagnosticRedactor>;

/** Mutable state of one snapshot being packaged. */
export type Packaging = {
  secrets: string[];
  root: string;
  temporary: string;
  sources: ReviewEvidenceSource[];
  limitations: string[];
  visited: Set<string>;
  totalBytes: number;
  redact: Redactor;
  redactValue: Redactor;
};

type EvidenceFormat = Extract<ReviewEvidenceSource, { status: 'available' }>['format'];

export type Sanitized = {
  body: Buffer;
  redacted: boolean;
  unsafeKey: boolean;
  format: EvidenceFormat;
};

export const exceedsBudget = (packaging: Packaging, bytes: number): boolean =>
  bytes > maximumBodyBytes || packaging.totalBytes + bytes > maximumTotalBytes;

const containsSecret = (secrets: string[], body: Buffer): boolean =>
  secrets.some(
    (secret) => secret && secretValueForms(secret).some((form) => body.includes(Buffer.from(form))),
  );

type JsonSanitization = { unsafeKey: boolean; redacted: boolean };

const sanitizeEntry = (
  packaging: Packaging,
  state: JsonSanitization,
  entry: { key: string; value: JsonValue },
): JsonValue => {
  const { key, value } = entry;
  state.unsafeKey ||= packaging.redact(key) !== key;
  if (keepsReference(key, value, packaging.redact)) {
    return value;
  }
  if (sensitiveKeyPattern.test(key)) {
    state.redacted ||= value !== '[REDACTED]';
    return '[REDACTED]';
  }
  return sanitizeJsonValue(packaging, state, value);
};

const sanitizeJsonValue = (
  packaging: Packaging,
  state: JsonSanitization,
  value: JsonValue,
): JsonValue => {
  if (typeof value === 'string') {
    const sanitized = parseJson(packaging.redactValue(JSON.stringify(value)));
    state.redacted ||= sanitized !== value;
    return sanitized;
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeJsonValue(packaging, state, item));
  }
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        sanitizeEntry(packaging, state, { key, value: item }),
      ]),
    );
  }
  return value;
};

const sanitizeJson = (
  packaging: Packaging,
  state: JsonSanitization,
  json: { text: string; space?: number | undefined },
): string => {
  try {
    return JSON.stringify(
      sanitizeJsonValue(packaging, state, parseJson(json.text)),
      null,
      json.space,
    );
  } catch {
    // Preserve malformed text; validation gaps belong to the manifest, not invented data.
    const sanitized = packaging.redact(json.text);
    state.redacted ||= sanitized !== json.text;
    return sanitized;
  }
};

const formatOf = (path: string, binary: boolean): EvidenceFormat => {
  if (binary) {
    return 'binary';
  }
  const extension = extname(path);
  if (extension === '.json') {
    return 'json';
  }
  return extension === '.jsonl' ? 'jsonl' : 'text';
};

export const sanitizeBody = (
  packaging: Packaging,
  path: string,
  content: { data: Buffer; binary: boolean },
): Sanitized => {
  const { data, binary } = content;
  const decoded = data.toString('utf8');
  let body = binary ? data : Buffer.from(packaging.redact(decoded));
  const extension = extname(path);
  const state = {
    unsafeKey: false,
    redacted: !['.json', '.jsonl'].includes(extension) && !body.equals(data),
  };
  if (!binary && extension === '.json') {
    body = Buffer.from(sanitizeJson(packaging, state, { text: decoded, space: 2 }));
  } else if (!binary && extension === '.jsonl') {
    body = Buffer.from(
      decoded
        .split('\n')
        .map((line) => (line.trim() ? sanitizeJson(packaging, state, { text: line }) : line))
        .join('\n'),
    );
  }
  return { body, ...state, format: formatOf(path, binary) };
};

/** Why the raw bytes cannot be copied at all, if they cannot. */
export const rawRefusal = (
  packaging: Packaging,
  data: Buffer,
  binary: boolean,
): string | undefined => {
  if (exceedsBudget(packaging, data.length)) {
    return 'Evidence storage budget exceeded; the body was not truncated or copied.';
  }
  if (binary && containsSecret(packaging.secrets, data)) {
    return 'Binary source contains a known secret and cannot be safely redacted.';
  }
  return undefined;
};

/** Why the sanitized body cannot be copied, if it cannot. */
export const sanitizedRefusal = (
  packaging: Packaging,
  sanitized: Sanitized,
): string | undefined => {
  if (sanitized.unsafeKey) {
    return 'Credential-bearing JSON keys cannot be safely copied or renamed.';
  }
  if (containsSecret(packaging.secrets, sanitized.body)) {
    return 'Known credential material remains after sanitization; body excluded.';
  }
  if (exceedsBudget(packaging, sanitized.body.length)) {
    return 'Sanitized evidence exceeds the storage budget; no partial body was copied.';
  }
  return undefined;
};
