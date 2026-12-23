import { execFile } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, expect, test } from 'vitest';
import { z } from 'zod';

const repository = import.meta.dirname;
const oxlint = join(repository, 'node_modules/.bin/oxlint');
const roots: string[] = [];

const reportSchema = z.object({
  diagnostics: z.array(
    z.object({ code: z.string().optional(), message: z.string(), help: z.string().optional() }),
  ),
});

afterAll(() => {
  for (const root of roots) {
    rmSync(root, { recursive: true, force: true });
  }
});

/** A throwaway copy of the repository's lint setup, so a sample can sit at its real path. */
const lintRoot = () => {
  const root = mkdtempSync(join(tmpdir(), 'malm-oxlint-'));
  roots.push(root);
  for (const file of ['oxlint.config.ts', 'tsconfig.base.json', 'apps/evals/tsconfig.json']) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    copyFileSync(join(repository, file), join(root, file));
  }
  symlinkSync(join(repository, 'lint'), join(root, 'lint'));
  symlinkSync(join(repository, 'node_modules'), join(root, 'node_modules'));
  return root;
};

type Diagnostic = { rule: string; message: string; help: string };

/** Lint `source` as if it were the repository file `filePath`; rules are named `plugin/rule`. */
const lintText = async (source: string, filePath: string): Promise<Diagnostic[]> => {
  const root = lintRoot();
  mkdirSync(dirname(join(root, filePath)), { recursive: true });
  writeFileSync(join(root, filePath), source);
  const { stdout } = await promisify(execFile)(
    oxlint,
    ['-c', 'oxlint.config.ts', '-f', 'json', filePath],
    { cwd: root },
  ).catch((error: { stdout: string }) => error);
  return reportSchema.parse(JSON.parse(stdout)).diagnostics.map(({ code, message, help }) => ({
    // A diagnostic without a rule is a parse error.
    rule: code?.replace(/^(.*)\((.*)\)$/u, '$1/$2') ?? 'parse',
    message,
    help: help ?? '',
  }));
};

const rulesFor = async (source: string, filePath: string) =>
  (await lintText(source, filePath)).map(({ rule }) => rule);

const messagesFrom = async (rule: string, source: string, filePath: string) =>
  (await lintText(source, filePath))
    .filter((diagnostic) => diagnostic.rule === rule)
    .map(({ message }) => message);

const helpFrom = async (rule: string, source: string, filePath: string) =>
  (await lintText(source, filePath))
    .filter((diagnostic) => diagnostic.rule === rule)
    .map(({ help }) => help);

test('tests use Vitest assertions instead of Node assert imports', async () => {
  const sources = [
    ...['node:assert', 'node:assert/strict', 'assert', 'assert/strict'].map(
      (name) => `import assert from '${name}'; assert(true);`,
    ),
    "import { expect } from 'vitest'; expect(true).toBe(true);",
  ];
  const violations = await Promise.all(
    sources.map(async (source) =>
      (await lintText(source, 'apps/evals/src/agents/codex/mcp-readiness.test.ts'))
        .filter((diagnostic) => diagnostic.rule === 'eslint/no-restricted-imports')
        .map(({ message, help }) => `${message} ${help}`),
    ),
  );
  const message =
    'Use Vitest expect for assertions; prefer full-object toStrictEqual and expect.assert for type narrowing.';
  expect(violations).toStrictEqual([
    [`'node:assert' import is restricted from being used. ${message}`],
    [`'node:assert/strict' import is restricted from being used. ${message}`],
    [`'assert' import is restricted from being used. ${message}`],
    [`'assert/strict' import is restricted from being used. ${message}`],
    [],
  ]);
});

test('tests reject weak matchers like toBeDefined, toBeTruthy, and toBeFalsy', async () => {
  const sources = [
    "import { expect, test } from 'vitest'; test('a', () => { expect(1).toBeDefined(); });",
    "import { expect, test } from 'vitest'; test('a', () => { expect(true).toBeTruthy(); });",
    "import { expect, test } from 'vitest'; test('a', () => { expect(false).toBeFalsy(); });",
    "import { expect, test } from 'vitest'; test('a', () => { expect(1).toBe(1); });",
  ];
  const violations = await Promise.all(
    sources.map(async (source) =>
      helpFrom(
        'vitest/no-restricted-matchers',
        source,
        'packages/contracts/src/serialization/canonical-json.test.ts',
      ),
    ),
  );
  expect(violations).toStrictEqual([
    ['Assert the concrete value with toStrictEqual/toBe instead of toBeDefined.'],
    ['Assert the concrete value (for example toBe(true) or toStrictEqual) instead of toBeTruthy.'],
    ['Assert the concrete value (for example toBe(false) or toBeNull) instead of toBeFalsy.'],
    [],
  ]);
});

test('Zod strict preset rejects z.any() and legacy z.string().uuid()', async () => {
  const sources = [
    "import { z } from 'zod'; export const badSchema = z.any();",
    "import { z } from 'zod'; export const legacySchema = z.string().uuid();",
    "import { z } from 'zod'; export const okSchema = z.uuid();",
  ];
  const violations = await Promise.all(
    sources.map(async (source) =>
      (
        await rulesFor(source, 'packages/contracts/src/serialization/canonical-json.schema.ts')
      ).filter((rule) => rule.startsWith('zod/')),
    ),
  );
  expect(violations).toStrictEqual([
    ['zod/no-any-schema'],
    ['zod/prefer-top-level-string-formats'],
    [],
  ]);
});

test('report renderers reject includes classification but allow array membership and UI search', async () => {
  const sources: [file: string, source: string][] = [
    ['render-trace.ts', "const message = 'text'; message.includes('<environment_context>');"],
    ['render-trace.ts', "const message = 'text'; message['includes']('marker');"],
    ['render-trace.ts', "['user', 'system'].includes('user');"],
    ['report.ts', "const query = 'text'; query.includes('search');"],
  ];
  const violations = await Promise.all(
    sources.map(async ([file, source]) =>
      messagesFrom(
        'eslint-js/no-restricted-syntax',
        source,
        `apps/evals/src/results/html/trace/${file}`,
      ),
    ),
  );
  const message =
    'Do not classify recorded content with includes(). Use structured evidence fields; preserve unknown content as recorded.';
  expect(violations).toStrictEqual([[message], [message], [], []]);
});

test('report copy rejects middle-dot separators without rejecting recorded data', async () => {
  const sources = [
    "console.log('20/21 passed · 1 failed');",
    'console.log(`20/21 passed · ${1} failed`);',
    "console.log('passed \\u00b7 failed');",
    "console.log('passed &middot; failed');",
    "console.log('passed &#183; failed');",
    "console.log('passed &#xB7; failed');",
    "console.log('20/21 passed, 1 failed');",
    'console.log(event.data);',
  ];
  const violations = await Promise.all(
    sources.map(async (source) =>
      messagesFrom(
        'eslint-js/no-restricted-syntax',
        source,
        'apps/evals/src/results/html/report.ts',
      ),
    ),
  );
  const message =
    'Do not use middle-dot separators in report copy. Use layout, separate labels, or a sentence.';
  expect(violations).toStrictEqual([
    [message],
    [message],
    [message],
    [message],
    [message],
    [message],
    [],
    [],
  ]);
});

test('URL regular expressions and chained ternaries are rejected', async () => {
  const check = (source: string) => rulesFor(source, 'apps/api/src/auth/web-app.ts');
  const [urlRegex, chained] = ['/^https?:\\/\\//u', '(n: number) => (n > 9 ? 3 : n > 5 ? 2 : 1)'];
  expect(await check(`export const a = ${urlRegex};`)).toContain('eslint-js/no-restricted-syntax');
  expect(await check(`export const a = ${chained};`)).toContain('eslint/no-nested-ternary');
  expect(await check('export const a = /^\\/v[12]\\//u.test("b") ? 1 : 2;')).toStrictEqual([]);
});

test('JavaScript source files are rejected everywhere outside generated output', async () => {
  const diagnostics = await lintText(
    "export const value = 'source';",
    'apps/evals/src/results/html/report.js',
  );
  expect(diagnostics.map(({ message }) => message)).toStrictEqual([
    'Project runtime source must be written in TypeScript.',
  ]);
});

test('boundary schemas infer data types while internal code can use ordinary types', async () => {
  const sources: [file: string, source: string][] = [
    [
      'agent-target.schema.ts',
      "import { z } from 'zod'; const agentTargetSchema = z.enum(['codex']); type AgentTarget = z.infer<typeof agentTargetSchema>;",
    ],
    ['agent-target.ts', "export type AgentTarget = 'codex';"],
    ['agent-target.ts', 'export interface AgentTarget { name: string }'],
    ['agent-target.schema.ts', 'export interface AgentTarget { name: string }'],
  ];
  const violations = await Promise.all(
    sources.map(async ([file, source]) =>
      messagesFrom(
        'malm/schema-derived-types',
        source,
        file.endsWith('.schema.ts')
          ? 'packages/eval-contracts/src/results/grade.schema.ts'
          : 'apps/cli/src/errors.ts',
      ),
    ),
  );
  expect(violations).toStrictEqual([
    [],
    [],
    [],
    ['Do not define interfaces. Export a Zod schema and infer its type with z.infer.'],
  ]);
});

test('Zod schemas stay in schema files and validate untrusted input', async () => {
  const sources: [file: string, source: string][] = [
    [
      'agent-target.schema.ts',
      "import { z } from 'zod'; export const agentTargetSchema = z.enum(['codex']);",
    ],
    [
      'agent-target.ts',
      "import { z } from 'zod'; export const agentTargetSchema = z.enum(['codex']);",
    ],
    [
      'errors.ts',
      "const isMissing = (error: RuntimeValue) => typeof error === 'object' && 'code' in error;",
    ],
  ];
  const violations = await Promise.all(
    sources.map(async ([file, source]) =>
      (
        await lintText(
          source,
          file.endsWith('.schema.ts')
            ? 'packages/eval-contracts/src/results/grade.schema.ts'
            : 'apps/cli/src/errors.ts',
        )
      )
        .filter(({ rule }) => rule.startsWith('malm/'))
        .map(({ message }) => message),
    ),
  );
  expect(violations).toStrictEqual([
    [],
    ['Define Zod schemas in a .schema.ts file, then import the schema where it is used.'],
    [
      'Validate unknown or RuntimeValue input with an imported Zod schema instead of handwritten runtime checks.',
      'Validate unknown or RuntimeValue input with an imported Zod schema instead of handwritten runtime checks.',
    ],
  ]);
});

test('type-only imports, z.infer, and non-reflective property access are required', async () => {
  const sources: [file: string, source: string][] = [
    [
      'agent-target.schema.ts',
      "import { z } from 'zod'; type AgentTarget = z.output<typeof agentTargetSchema>; const agentTargetSchema = z.enum(['codex']);",
    ],
    ['errors.ts', "const code = Reflect.get(error, 'code');"],
    [
      'errors.ts',
      "import { RuntimeValue } from '@malm/contracts'; const value: RuntimeValue = null;",
    ],
  ];
  const rules = new Set([
    'zod/consistent-schema-output-type-style',
    'eslint-js/no-restricted-syntax',
    'typescript/consistent-type-imports',
  ]);
  const violations = await Promise.all(
    sources.map(async ([file, source]) =>
      (
        await lintText(
          source,
          file.endsWith('.schema.ts')
            ? 'packages/eval-contracts/src/results/grade.schema.ts'
            : 'apps/cli/src/errors.ts',
        )
      )
        .filter(({ rule }) => rules.has(rule))
        .map(({ rule }) => rule),
    ),
  );
  expect(violations).toStrictEqual([
    ['zod/consistent-schema-output-type-style'],
    ['eslint-js/no-restricted-syntax'],
    ['typescript/consistent-type-imports'],
  ]);
});

test('finite string domains use Zod enums', async () => {
  const sources = [
    "import { z } from 'zod'; export const agentTargetSchema = z.enum(['codex', 'claude']);",
    "import { z } from 'zod'; export const agentTargetSchema = z.union([z.literal('codex'), z.literal('claude')]);",
  ];
  const violations = await Promise.all(
    sources.map(async (source) =>
      messagesFrom(
        'zod/prefer-enum-over-literal-union',
        source,
        'packages/eval-contracts/src/results/grade.schema.ts',
      ),
    ),
  );
  expect(violations).toStrictEqual([
    [],
    ['Replace this union of string literals with `z.enum()`.'],
  ]);
});

test('discriminated unions compose named variant schemas', async () => {
  const sources = [
    "import { z } from 'zod'; const httpResponseEvidenceSchema = z.object({ kind: z.literal('http-response') }); const robotsPolicyEvidenceSchema = z.object({ kind: z.literal('robots-policy') }); const evidenceSchema = z.discriminatedUnion('kind', [httpResponseEvidenceSchema, robotsPolicyEvidenceSchema]);",
    "import { z } from 'zod'; const evidenceSchema = z.discriminatedUnion('kind', [z.object({ kind: z.literal('http-response') })]);",
  ];
  const violations = await Promise.all(
    sources.map(async (source) =>
      messagesFrom(
        'malm/no-inline-discriminated-union-variants',
        source,
        'packages/eval-contracts/src/results/grade.schema.ts',
      ),
    ),
  );
  expect(violations).toStrictEqual([
    [],
    ['Define each discriminated-union variant as a named schema, then compose those schemas here.'],
  ]);
});

test('system error codes are read through errorCode instead of hand-written guards', async () => {
  const sources = [
    "try { JSON.parse('{}'); } catch (error) { if (error instanceof Error && 'code' in error && error.code === 'ENOENT') { throw error; } }",
    "import { errorCode } from '@malm/os-compat'; try { JSON.parse('{}'); } catch (error) { if (errorCode(error) === 'ENOENT') { throw error; } }",
  ];
  const violations = await Promise.all(
    sources.map(async (source) =>
      messagesFrom(
        'eslint-js/no-restricted-syntax',
        source,
        'apps/cli/src/workspace/workspace-layout.ts',
      ),
    ),
  );
  expect(violations).toStrictEqual([
    [
      "Use errorCode(error) from '@malm/os-compat' instead of hand-written `'code' in error` guards.",
    ],
    [],
  ]);
});

test('guardrail rules cannot be disabled inline and every disable needs a reason', async () => {
  const sources = [
    '// eslint-disable-next-line @typescript-eslint/no-unsafe-assignment -- fixture\nexport const value = 1;',
    '// eslint-disable-next-line typescript/no-unsafe-assignment -- fixture\nexport const value = 1;',
    '// eslint-disable-next-line curly\nif (Math.random()) console.log(1);',
    '// eslint-disable-next-line curly -- single statement fixture\nif (Math.random()) console.log(1);',
    '// eslint-disable-next-line @eslint-community/eslint-comments/require-description -- fixture\nexport const value = 1;',
    '// oxlint-disable-next-line curly -- single statement fixture\nif (Math.random()) console.log(1);',
  ];
  const violations = await Promise.all(
    sources.map(async (source) =>
      (await rulesFor(source, 'packages/os-compat/src/errors.ts')).filter(
        (rule) =>
          rule.startsWith('@eslint-community/eslint-comments/') ||
          rule === 'eslint/no-warning-comments',
      ),
    ),
  );
  expect(violations).toStrictEqual([
    ['@eslint-community/eslint-comments/no-restricted-disable'],
    ['@eslint-community/eslint-comments/no-restricted-disable'],
    ['@eslint-community/eslint-comments/require-description'],
    [],
    ['@eslint-community/eslint-comments/no-restricted-disable'],
    ['eslint/no-warning-comments'],
  ]);
});

test('inline rule configuration cannot switch off guardrails', async () => {
  const rules = await rulesFor(
    "/* eslint no-restricted-syntax: off -- local override */\nexport const read = (error: Error) => 'code' in error;",
    'packages/os-compat/src/errors.ts',
  );
  expect(rules).toContain('@eslint-community/eslint-comments/no-use');
  expect(rules).toContain('eslint-js/no-restricted-syntax');
});

test('report renderers keep the errno guard ban', async () => {
  expect(
    await messagesFrom(
      'eslint-js/no-restricted-syntax',
      "export const read = (error: Error) => 'code' in error;",
      'apps/evals/src/results/html/render-markdown.ts',
    ),
  ).toStrictEqual([
    "Use errorCode(error) from '@malm/os-compat' instead of hand-written `'code' in error` guards.",
  ]);
});

test('source parses JSON through Zod while tests may call JSON.parse', async () => {
  const source = "export const value: unknown = JSON.parse('1');\n";
  expect(await rulesFor(source, 'packages/os-compat/src/errors.ts')).toStrictEqual([
    'eslint/no-restricted-properties',
  ]);
  expect(await rulesFor(source, 'packages/os-compat/src/errors.test.ts')).toStrictEqual([]);
  expect(
    await rulesFor(source, 'packages/contracts/src/serialization/canonical-json.ts'),
  ).toStrictEqual([]);
});

test('size limits cannot be disabled inline', async () => {
  expect(
    await rulesFor(
      '// eslint-disable-next-line max-params -- wide signature\nexport const add = (a: number, b: number, c: number, d: number) => a + b + c + d;\n',
      'packages/os-compat/src/errors.ts',
    ),
  ).toStrictEqual(['@eslint-community/eslint-comments/no-restricted-disable']);
});

test('tests cannot be skipped, focused, left unfinished or run without an assertion', async () => {
  const sources = [
    "import { test } from 'vitest'; test.todo('later');",
    "import { expect, test } from 'vitest'; test.skip('off', () => { expect(1).toBe(1); });",
    "import { describe, expect, test } from 'vitest'; describe.skip('off', () => { test('a', () => { expect(1).toBe(1); }); });",
    "import { expect, test } from 'vitest'; test.only('focus', () => { expect(1).toBe(1); });",
    "import { test } from 'vitest'; test('nothing checked', () => { console.log('ran'); });",
    "import { expect, test } from 'vitest'; test('checked', () => { expect(1).toBe(1); });",
  ];
  const violations = await Promise.all(
    sources.map(async (source) => rulesFor(source, 'packages/os-compat/src/errors.test.ts')),
  );
  expect(violations).toStrictEqual([
    ['vitest/warn-todo'],
    ['vitest/no-disabled-tests'],
    ['vitest/no-disabled-tests'],
    ['vitest/no-focused-tests'],
    ['vitest/expect-expect'],
    [],
  ]);
});

test('CLI code throws CliError instead of a bare Error', async () => {
  const lint = async (filePath: string, source: string) =>
    messagesFrom('eslint-js/no-restricted-syntax', source, filePath);
  const message =
    'Throw a CliError (or a cliErrors helper) with a declared code and a hint, not a bare Error.';
  const apiMessage =
    'Throw an ApiError (client-visible failure) or an InvariantError (a Malm bug), not a bare Error.';
  expect(
    await Promise.all([
      lint('apps/cli/src/presentation.ts', "throw new Error('failed');"),
      lint('apps/cli/src/presentation.ts', "throw new TypeError('failed');"),
      lint('apps/cli/src/commands.test.ts', "throw new Error('failed');"),
      lint('apps/api/src/cli-version.ts', "throw new Error('failed');"),
      lint('apps/api/src/cli-version.test.ts', "throw new Error('failed');"),
      lint(
        'packages/eval-contracts/src/platform/grading/validate.ts',
        "throw new Error('failed');",
      ),
      lint('packages/http-client/src/client.ts', "throw new Error('failed');"),
    ]),
  ).toStrictEqual([[message], [], [], [apiMessage], [], [apiMessage], [apiMessage]]);
});

test('evaluation code throws coded errors instead of a bare Error', async () => {
  const lint = async (filePath: string, source: string) =>
    messagesFrom('eslint-js/no-restricted-syntax', source, filePath);
  const message =
    'Throw an EvaluationError (from a catalogue entry) for a failure the user can fix, or an InvariantError for a bug in Malm, not a bare Error.';
  expect(
    await Promise.all([
      lint('apps/evals/src/storage/trial-storage.ts', "throw new Error('failed');"),
      lint('apps/evals/src/storage/trial-storage.ts', "throw new InvariantError('failed');"),
      lint('apps/evals/src/storage/trial-storage.test.ts', "throw new Error('failed');"),
    ]),
  ).toStrictEqual([[message], [], []]);
});

test('imports must resolve, with the TypeScript resolver', async () => {
  const sources = [
    "import { nope } from './missing.ts';\nexport const value = nope;",
    "import { parseJson } from '@malm/contracts';\nexport const value = parseJson;",
  ];
  const violations = await Promise.all(
    sources.map(async (source) =>
      (await rulesFor(source, 'packages/os-compat/src/errors.ts')).filter(
        (rule) => rule === 'import-x-js/no-unresolved',
      ),
    ),
  );
  expect(violations).toStrictEqual([['import-x-js/no-unresolved'], []]);
});

test('the parser rejects duplicate parameters and legacy octal literals in TypeScript', async () => {
  // ESLint's no-dupe-args and no-octal; in modules and strict code they are syntax errors.
  const diagnostics = await lintText(
    'export function add(a: number, a: number) { return a + 071; }\n',
    'packages/os-compat/src/errors.ts',
  );
  expect(
    diagnostics.filter(({ rule }) => rule === 'parse').map(({ message }) => message),
  ).toStrictEqual([
    'Identifier `a` has already been declared',
    "'0'-prefixed octal literals and octal escape sequences are deprecated",
  ]);
});
