import { expect, test } from 'vitest';
import { parseJson, type JsonValue } from '@malm/contracts';
import { createTraceValueRedactor } from '../../results/trace/redact-trace-value.ts';
import { sanitizeBody } from '../review/sanitize-evidence.ts';
import { createDiagnosticRedactor } from './diagnostic-redactor.ts';

/** Made-up values. `live` is unknown to Malm, so only its shape or label can hide it. */
const known = 'Kn0wn/Secret+Value=42 "q"';
const pem = '-----BEGIN PRIVATE KEY-----\nMIIfake0line1\nMIIfake0line2\n-----END PRIVATE KEY-----';
const live = 'zQ9fakeLive7Value';
/** In two parts, so the repository's secret scanner does not take it for a real key. */
const cloudKey = ['AKIA', 'ABCDEFGHIJKLMNOP'].join('');
const secrets = [known, pem];

const packaging = () => ({
  secrets,
  root: '',
  temporary: '',
  sources: [],
  limitations: [],
  visited: new Set<string>(),
  totalBytes: 0,
  redact: createDiagnosticRedactor(secrets, 'evidence'),
  redactValue: createDiagnosticRedactor(secrets, 'structured'),
});

const sanitized = (path: string, text: string) =>
  sanitizeBody(packaging(), path, { data: Buffer.from(text), binary: false }).body.toString();

/** Every way Malm writes JSON: review evidence, execution and analysis output, saved traces. */
const jsonPaths = {
  evidence: (value: JsonValue) => parseJson(sanitized('a.json', JSON.stringify(value))),
  evidenceLines: (value: JsonValue) => parseJson(sanitized('a.jsonl', JSON.stringify(value))),
  structured: (value: JsonValue) =>
    parseJson(createDiagnosticRedactor(secrets, 'structured')(JSON.stringify(value))),
  trace: (value: JsonValue) => parseJson(createTraceValueRedactor(secrets)(value)),
};

const textPaths: Record<string, (text: string) => JsonValue> = {
  evidence: (text: string) => sanitized('a.txt', text),
  diagnostic: createDiagnosticRedactor(secrets),
  trace: createTraceValueRedactor(secrets),
  structured: (text: string) =>
    parseJson(createDiagnosticRedactor(secrets, 'structured')(JSON.stringify(text))),
};

const through = <In, Out>(paths: Record<string, (value: In) => Out>, value: In) =>
  Object.fromEntries(Object.entries(paths).map(([name, redact]) => [name, redact(value)]));

const same = (paths: object, value: JsonValue) =>
  Object.fromEntries(Object.keys(paths).map((name) => [name, value]));

const base64 = Buffer.from(known).toString('base64');

const hiddenText: Record<string, string> = {
  'known value in prose': `value ${known} here`,
  'known value, JSON escaped': JSON.stringify({ note: known }),
  'known value, URL encoded': `https://x.example/?q=${encodeURIComponent(known)}`,
  'known value, Base64': `blob ${base64}`,
  'login after a placeholder header': `curl -H "Authorization: Bearer <key>" -u admin:${live}`,
  'known value after a placeholder header': `curl -H "Authorization: Bearer $TOKEN" -d '${known}'`,
  'known value over several lines': `key:\n${pem}\n`,
  'known value over several lines, JSON escaped': JSON.stringify({ note: pem }),
  'bearer header': `Authorization: Bearer ${live}`,
  'raw header': `authorization: ${live}`,
  'header after a placeholder word': `Authorization: Bearer <key> ${live}`,
  'header glued to a placeholder': `curl -H "Authorization: Bearer $TOKEN"${live}`,
  'header with a shell default': `"Authorization: Bearer \${TOKEN:-${live}}"`,
  'header with a value in angle brackets': `Authorization: Bearer <${live}>`,
  'second header on the line': `curl -H "Authorization: Bearer <key>" -H "Cookie: id=${live}"`,
  'flag after a placeholder header': `curl -H "Authorization: Bearer <key>" --token ${live}`,
  'cookie with a placeholder first': `Cookie: a=<id>; session=${live}`,
  'login in a URL': `https://user:${live}@registry.example/x`,
  'login in a URL, user npm': `https://npm:${live}@registry.example/x`,
  'login in a URL, user npm, IP host': `https://npm:${live}@10.0.0.1/x`,
  'login without a scheme, user npm': `npm:${live}@10.0.0.1:8080`,
  'flag value': `tool --api-key ${live}`,
  assignment: `api_key=${live}`,
  'JSON text value': `{"api_key": "${live}"}`,
};

const hiddenJson: Record<string, JsonValue> = {
  'plain value': { API_KEY: live },
  'nested value': { API_KEY: { value: live } },
  'value in a list': { API_KEY: [live] },
  'value named secret under a lowercase key': { api_key: { secret: live } },
  'value where a secret name belongs': { API_KEY: { secret: live } },
  'vendor key where a secret name belongs': { API_KEY: { secret: 'sk-fake-abc' } },
  'known value where a secret name belongs': { API_KEY: { secret: known } },
  'value where an env name belongs': { API_KEY: { kind: 'env', from_env: live } },
  'cloud key where an env name belongs': {
    API_KEY: { kind: 'env', from_env: cloudKey },
  },
  'reference with an extra field': { API_KEY: { secret: 'my-key', value: live } },
  'env reference with an extra field': { API_KEY: { kind: 'env', from_env: 'A_KEY', value: live } },
  'bare secret field': { secret: live },
  'authorization object': { AUTHORIZATION: { value: live } },
};

const keptText: Record<string, string> = {
  'package version': 'malm eval setup --init --source npm:vitest@5.1.2 --command vitest',
  'package version in quotes': '"npm:vitest@5.1.2-beta.1"',
  'package version ending a sentence': 'It pins npm:vitest@5.1.2.',
};

const keptJson: Record<string, JsonValue> = {
  'env reference': {
    env: { ANTHROPIC_API_KEY: { kind: 'env', from_env: 'ANTHROPIC_API_KEY' } },
  },
  'secret reference': { env: { SI_API_KEY: { secret: 'si-api-key' } } },
};

/** Names that could be values: words, one word, short groups, and a plain name other than its key. */
const doubtfulNames = [
  'correct-horse-battery-staple',
  'hunter',
  'a1b2-c3d4-e5f6-g7h8-j9k0',
  'abcd-efgh-ijkl-mnop',
  'slashinfra-api-key',
];

test.each(Object.entries(hiddenText))('text hides: %s', (_name, text) => {
  const out = JSON.stringify(through(textPaths, text));
  const forms = [live, 'Kn0wn', encodeURIComponent(known), base64, 'MIIfake0line'];
  expect(forms.filter((form) => out.includes(form))).toStrictEqual([]);
});

test.each(Object.entries(hiddenJson))('JSON hides: %s', (_name, value) => {
  const out = JSON.stringify(through(jsonPaths, value));
  const forms = [live, 'sk-fake-abc', 'Kn0wn', cloudKey];
  expect(forms.filter((form) => out.includes(form))).toStrictEqual([]);
});

test.each(Object.entries(keptText))('text keeps: %s', (_name, text) => {
  expect(through(textPaths, text)).toStrictEqual(same(textPaths, text));
});

test.each(Object.entries(keptJson))('JSON keeps: %s', (_name, value) => {
  expect(through(jsonPaths, value)).toStrictEqual(same(jsonPaths, value));
});

test.each(doubtfulNames)('a name that does not repeat its key is hidden: %s', (name) => {
  const from_env = name.toUpperCase().replaceAll('-', '_');
  const entries = { DB_PASSWORD: { secret: name }, DB_TOKEN: { kind: 'env', from_env } };
  const hidden = '[REDACTED]';
  const blank = { DB_PASSWORD: hidden, DB_TOKEN: hidden };
  expect(through(jsonPaths, { env: entries, other: entries, ...entries })).toStrictEqual(
    same(jsonPaths, {
      env: { DB_PASSWORD: { secret: hidden }, DB_TOKEN: { kind: 'env', from_env: hidden } },
      other: blank,
      ...blank,
    }),
  );
});

test.each([
  ['headers', 'Authorization: Bearer <key> '.repeat(1400)],
  ['headers far apart', `Authorization: Bearer <key> ${'x '.repeat(10000)}`.repeat(50)],
  ['package versions', 'npm:vitest@5.1.2 '.repeat(5000)],
  ['near package versions', 'npm:vitest@5.1.2-a.1.1.1.1.1!'.repeat(5000)],
])('a long hostile line stays fast: %s', (_name, line) => {
  const started = performance.now();
  through(textPaths, line);
  expect(performance.now() - started).toBeLessThan(5000);
});
