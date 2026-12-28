import { expect, test } from 'vitest';
import { createDiagnosticRedactor } from './diagnostic-redactor.ts';

test('structured redaction preserves JSON and research prose while removing credentials', () => {
  const content = 'Token count and credential handling; hash: ' + 'a'.repeat(64);
  const input = {
    content,
    nested: {
      access_token: { value: 'private' },
      api_key: 'private',
      authorization: 'Bearer private',
      'proxy-authorization': 'Bearer private',
      cookie: 'session=private',
      'set-cookie': 'session=private',
    },
    values: ['saved-test-value', { password: 'private', result: true }],
    'saved-test-value': 'must not persist',
    command: '--token private',
    assignment: 'api_key="private"',
  };
  const redact = createDiagnosticRedactor(['saved-test-value'], 'structured');
  expect(JSON.parse(redact(JSON.stringify(input)))).toStrictEqual({
    content,
    nested: {
      access_token: '[REDACTED]',
      api_key: '[REDACTED]',
      authorization: '[REDACTED]',
      'proxy-authorization': '[REDACTED]',
      cookie: '[REDACTED]',
      'set-cookie': '[REDACTED]',
    },
    values: ['[REDACTED]', { password: '[REDACTED]', result: true }],
    command: '[REDACTED]',
    assignment: '[REDACTED]',
  });
});

test('evidence preserves hashes and structured malformed output stays redacted text', () => {
  const hash = 'a'.repeat(64);
  expect({
    evidence: createDiagnosticRedactor(
      ['saved-test-value'],
      'evidence',
    )(`hash: ${hash}; saved-test-value`),
    malformed: createDiagnosticRedactor(
      ['saved-test-value'],
      'structured',
    )('{"value":"saved-test-value"'),
    diagnostic: createDiagnosticRedactor(['saved-test-value'])('saved-test-value'),
  }).toStrictEqual({
    evidence: `hash: ${hash}; [REDACTED]`,
    malformed: '{"value":"[REDACTED]"',
    diagnostic: '[REDACTED]',
  });
});

test('Base64 and Base64url forms of a known value are redacted', () => {
  const secret = 'saved-value-ÿÿ';
  const base64 = Buffer.from(secret).toString('base64');
  const base64url = Buffer.from(secret).toString('base64url');
  expect.assert(base64 !== base64url);
  expect(createDiagnosticRedactor([secret])(`payload ${base64} then ${base64url}`)).toStrictEqual(
    'payload [REDACTED] then [REDACTED]',
  );
});

test('a placeholder after a credential flag is kept, a value is still removed', () => {
  const text =
    'Run `malm sandboxes use e2b --secret <name>`, then token=<VALUE>; --client-secret e2b-live --token <a>live';
  const expected =
    'Run `malm sandboxes use e2b --secret <name>`, then token=<VALUE>; [REDACTED] [REDACTED]';
  const structured: unknown = JSON.parse(
    createDiagnosticRedactor([], 'structured')(JSON.stringify({ text })),
  );
  expect({ diagnostic: createDiagnosticRedactor([])(text), structured }).toStrictEqual({
    diagnostic: expected,
    structured: { text: expected },
  });
});

test('prose naming a credential keeps the next word; flags and assignments still redact', () => {
  const text = 'Run malm secrets add slashinfra-api-key --use trial; --token live1; api_key=live2';
  expect(createDiagnosticRedactor([], 'evidence')(text)).toBe(
    'Run malm secrets add slashinfra-api-key --use trial; [REDACTED]; [REDACTED]',
  );
});

test('a secret name and an env entry are kept; a real credential beside them is removed', () => {
  const text =
    'malm sandboxes use e2b --secret e2b-key; { "secret": "mcp-api" }; "ANTHROPIC_API_KEY": { "kind": "env" }; "api_key": "live1"; secret=live2';
  const expected =
    'malm sandboxes use e2b --secret e2b-key; { "secret": "mcp-api" }; "ANTHROPIC_API_KEY": { "kind": "env" }; [REDACTED]; [REDACTED]';
  expect(createDiagnosticRedactor([], 'evidence')(text)).toBe(expected);
});

test('a shell export keeps its name, and only an exact placeholder keeps its value', () => {
  const redact = createDiagnosticRedactor(['saved-test-value'], 'evidence');
  const kept = [
    'export API_KEY=""',
    "export API_KEY=''",
    'export API_KEY=...',
    'export API_KEY="<your-key>"',
    'export API_KEY=$OPENAI_KEY',
    'export API_KEY="${OPENAI_KEY}"',
    '`export API_KEY=...`',
    '--token $TOKEN',
  ];
  expect(kept.map(redact)).toStrictEqual(kept);
  expect(
    [
      'export API_KEY=live1',
      'export API_KEY="live1"',
      'export API_KEY=$live1',
      'export API_KEY=...live1',
      'export API_KEY=$KEY"live1"',
      'export API_KEY=live1=...',
      'export API_KEY=${KEY:-live1}',
      'export API_KEY=saved-test-value',
      'api_key=live1',
    ].map(redact),
  ).toStrictEqual([
    'export API_KEY=[REDACTED]',
    'export API_KEY=[REDACTED]',
    'export API_KEY=[REDACTED]',
    'export API_KEY=[REDACTED]',
    'export API_KEY=[REDACTED]',
    'export API_KEY=[REDACTED]',
    'export API_KEY=[REDACTED]}',
    'export API_KEY=[REDACTED]',
    '[REDACTED]',
  ]);
});

test('only a plan login file reference is kept', () => {
  const kept = '"apiKey": "{file:/run/malm-plan/opencode-go/api-key}"';
  const workspace = '"x-opencode-api-key": "{file:/run/malm-plan/opencode-go/workspace}"';
  const redact = createDiagnosticRedactor([], 'evidence');
  expect(
    [
      kept,
      workspace,
      '"apiKey": "{file:/run/malm-plan/opencode-go/sk-ant-api03-FAKEKEY}"',
      '"apiKey": "{file:/run/malm-plan/opencode-go/../FAKEKEY}"',
      '"apiKey": "{file:sk-ant-api03-FAKEKEY}"',
      '"apiKey": "{file:/etc/passwd}"',
      '"apiKey": "live1"',
      '"token": "{file:/run/malm-plan/opencode-go/key}live2"',
    ].map(redact),
  ).toStrictEqual([kept, workspace, ...Array<string>(6).fill('[REDACTED]')]);
});
