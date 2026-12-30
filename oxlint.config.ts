import { readFileSync } from 'node:fs';

import { defineConfig } from 'oxlint';
import type { OxlintConfig } from 'oxlint';

import {
  eslintCommentsRecommended,
  eslintRecommended,
  importRecommended,
  typescriptRecommended,
  typescriptStrictTypeChecked,
  vitestRecommended,
  zodStrict,
} from './lint/presets.ts';

type Rules = NonNullable<OxlintConfig['rules']>;

const typescriptFiles = ['**/*.{ts,tsx,mts,cts}'];
const evaluationsTsconfigSchema = { exclude: [''] };
const { exclude: evaluationRunnerStandaloneFiles }: typeof evaluationsTsconfigSchema = JSON.parse(
  readFileSync(new URL('./apps/evals/tsconfig.json', import.meta.url), 'utf8'),
);
const runtimeAssetTypeScriptFiles = [
  ...evaluationRunnerStandaloneFiles.map((file) => `apps/evals/${file}`),
  'apps/cli/postinstall.ts',
];
const toolingTypeScriptFiles = [
  'apps/*/build*.ts',
  'apps/api/drizzle.next.config.ts',
  'apps/api/esbuild.ts',
  'apps/evals/build*.ts',
  'oxlint.config.ts',
  'oxlint.config.test.ts',
  'vitest.config.ts',
  'vitest.setup.ts',
  'lint/**/*.ts',
];
const testFiles = [
  '**/*.test.ts',
  '**/*.spec.ts',
  '**/*.browser.ts',
  '**/test/**/*.ts',
  '**/tests/**/*.ts',
];
// Generated data, not hand-written code.
const generatedTypeScriptFiles: string[] = [];
const sizeLimit = (
  max: number,
): ['error', { max: number; skipBlankLines: boolean; skipComments: boolean }] => [
  'error',
  { max, skipBlankLines: true, skipComments: true },
];

const restrictedTypePredicate = {
  selector:
    "TSTypePredicate:has(TSTypeReference[typeName.name='Record'] > TSTypeParameterInstantiation > TSUnknownKeyword)",
  message:
    'Do not use Record<string, unknown> as a type predicate. Validate a domain schema or guard the fields this call site needs.',
};

const systemErrorGuardRule = {
  selector: "BinaryExpression[operator='in'][left.value='code']",
  message:
    "Use errorCode(error) from '@malm/os-compat' instead of hand-written `'code' in error` guards.",
};

const reflectRule = {
  selector: "MemberExpression[object.type='Identifier'][object.name='Reflect']",
  message: 'Do not use Reflect. Validate untrusted values with Zod schemas.',
};

const urlRegexRule = {
  selector: 'Literal[regex.pattern=/https?[?]?:/]',
  message:
    'Do not read or check a URL with a regular expression. Use URL, or z.url() and z.hostname() in a schema.',
};

const reportCopyRule = {
  selector:
    'Literal[value=/·|&middot;|&#0*183;|&#x0*[bB]7;/], TemplateElement[value.cooked=/·|&middot;|&#0*183;|&#x0*[bB]7;/], JSXText[value=/·|&middot;|&#0*183;|&#x0*[bB]7;/]',
  message:
    'Do not use middle-dot separators in report copy. Use layout, separate labels, or a sentence.',
};

/** What database connections and transactions are called; `Map.delete` and `Set.delete` look the same to the rule. */
const databaseNames = [
  'admin',
  'client',
  'controllerDb',
  'database',
  'db',
  'pool',
  'session',
  'tx',
];

const bareErrorRule = (message: string) => ({
  selector: "ThrowStatement > NewExpression[callee.name='Error']",
  message,
});

/** Rules agents must not switch off inline; change the rule or the code instead. Both rule-name spellings oxlint accepts. */
const restrictedDisables = [
  '@typescript-eslint/no-unsafe-*',
  'typescript/no-unsafe-*',
  '@typescript-eslint/no-explicit-any',
  'typescript/no-explicit-any',
  '@typescript-eslint/consistent-type-assertions',
  'typescript/consistent-type-assertions',
  '@typescript-eslint/ban-ts-comment',
  'typescript/ban-ts-comment',
  'malm/*',
  'zod/*',
  'no-restricted-syntax',
  'eslint-js/no-restricted-syntax',
  'no-warning-comments',
  'eslint/no-warning-comments',
  'no-restricted-properties',
  'eslint/no-restricted-properties',
  'no-nested-ternary',
  'eslint/no-nested-ternary',
  'complexity',
  'eslint/complexity',
  'max-*',
  'eslint/max-*',
  'oxc/*',
  'drizzle/*',
  '@eslint-community/eslint-comments/*',
];

const runtimeAssetsAndTooling = [...runtimeAssetTypeScriptFiles, ...toolingTypeScriptFiles];

// The options are the ones ESLint resolved for these rules, so the checks stay the same.
const unicornRules: Rules = {
  'unicorn/no-instanceof-builtins': [
    'error',
    { useErrorIsError: false, strategy: 'loose', include: [], exclude: [] },
  ],
  'unicorn/no-new-array': 'error',
  'unicorn/prefer-array-find': 'error', // oxlint also reports findLast cases (ESLint's checkFromLast).
  'unicorn/prefer-array-flat': 'error',
  'unicorn/prefer-array-flat-map': 'error',
  'unicorn/prefer-array-some': 'error',
  'unicorn/prefer-at': ['error', { getLastElementFunctions: [], checkAllIndexAccess: false }],
  'unicorn/prefer-date-now': 'error',
  'unicorn/prefer-includes': 'error',
  'unicorn/prefer-math-trunc': 'error',
  'unicorn/prefer-modern-math-apis': 'error',
  'unicorn/prefer-node-protocol': 'error',
  'unicorn/prefer-number-properties': ['error', { checkInfinity: false, checkNaN: false }],
  'unicorn/prefer-object-from-entries': 'error',
  'unicorn/prefer-set-has': 'error',
  'unicorn/prefer-string-replace-all': 'error',
  'unicorn/prefer-string-slice': 'error',
  'unicorn/prefer-string-starts-ends-with': 'error',
  'unicorn/prefer-string-trim-start-end': 'error',
  'unicorn/prefer-structured-clone': 'error',
};
// oxlint does not implement these unicorn rules yet; they run from eslint-plugin-unicorn.
const unicornPluginRules: Rules = Object.fromEntries(
  [
    'no-for-loop',
    'prefer-abort-signal-any',
    'prefer-abort-signal-timeout',
    'prefer-promise-with-resolvers',
    'prefer-url-can-parse',
  ].map((rule) => [`unicorn-js/${rule}`, 'error']),
);

export default defineConfig({
  // Every rule is listed below; oxlint's default categories stay off so nothing runs unannounced.
  categories: { correctness: 'off' },
  plugins: ['eslint', 'typescript', 'unicorn', 'import', 'vitest', 'oxc'],
  jsPlugins: [
    './lint/plugin.ts',
    './lint/eslint-core.ts',
    './lint/import-plugin.ts',
    'eslint-plugin-zod',
    './lint/comments-plugin.ts',
    { name: 'unicorn-js', specifier: 'eslint-plugin-unicorn' },
    'eslint-plugin-drizzle',
  ],
  env: { builtin: true, node: true },
  ignorePatterns: [
    '**/dist/**',
    '**/node_modules/**',
    '.data/**',
    '.local/**',
    'output/**',
    'outputs/**',
    'coverage/**',
    // apps/web has its own oxlint config with the web app's rules.
    'apps/web/**',
    'fixtures/local-eval-run/*/project/**',
    'experiments/plan-09/runs/**',
    // Mintlify renders these JSX snippets; they are not project source.
    'docs/site/snippets/**',
  ],
  rules: {
    ...eslintCommentsRecommended,
    '@eslint-community/eslint-comments/require-description': 'error',
    // Inline rule configuration (/* eslint rule: off */) would bypass no-restricted-disable.
    '@eslint-community/eslint-comments/no-use': [
      'error',
      {
        allow: [
          'eslint-disable',
          'eslint-enable',
          'eslint-disable-line',
          'eslint-disable-next-line',
        ],
      },
    ],
    '@eslint-community/eslint-comments/no-restricted-disable': ['error', ...restrictedDisables],
    // An oxlint-* directive would skip the eslint-comments checks; write eslint-disable with a reason.
    'no-warning-comments': [
      'error',
      { terms: ['oxlint-disable', 'oxlint-enable'], location: 'start' },
    ],
  },
  overrides: [
    { files: typescriptFiles, rules: eslintRecommended },
    { files: typescriptFiles, excludeFiles: runtimeAssetTypeScriptFiles, rules: importRecommended },
    {
      files: [
        'apps/evals/src/results/html/report.ts',
        'apps/evals/src/results/html/report-app/report-views.ts',
      ],
      env: { browser: true },
    },
    {
      files: typescriptFiles,
      excludeFiles: runtimeAssetsAndTooling,
      rules: typescriptStrictTypeChecked,
    },
    { files: runtimeAssetTypeScriptFiles, rules: typescriptRecommended },
    {
      files: typescriptFiles,
      excludeFiles: toolingTypeScriptFiles,
      rules: {
        'typescript/no-explicit-any': 'error',
        'typescript/use-unknown-in-catch-callback-variable': 'off',
        'typescript/consistent-type-assertions': ['error', { assertionStyle: 'never' }],
        'eslint-js/no-restricted-syntax': [
          'error',
          restrictedTypePredicate,
          systemErrorGuardRule,
          reflectRule,
          urlRegexRule,
        ],
      },
    },
    {
      // An update or delete without a condition changes every row, in every organization.
      files: typescriptFiles,
      rules: {
        'drizzle/enforce-update-with-where': ['error', { drizzleObjectName: [] }],
        'drizzle/enforce-delete-with-where': ['error', { drizzleObjectName: databaseNames }],
      },
    },
    {
      // Older files still hold raw queries, so only a lint of changed files refuses them.
      // Tests read the database apart from the code they check, and database/ sets it up.
      files: process.env['LINT_CHANGED_FILES'] ? ['apps/api/src/**/*.ts'] : [],
      excludeFiles: [...testFiles, '**/*.fixture.ts', 'apps/api/src/database/**'],
      rules: { 'malm/no-raw-sql': ['error', databaseNames] },
    },
    {
      // Every CLI failure reaches people and agents with a stable code and a recovery hint.
      files: ['apps/cli/src/**/*.ts'],
      excludeFiles: [...testFiles, '**/*.fixture.ts'],
      rules: {
        'eslint-js/no-restricted-syntax': [
          'error',
          restrictedTypePredicate,
          systemErrorGuardRule,
          reflectRule,
          urlRegexRule,
          bareErrorRule(
            'Throw a CliError (or a cliErrors helper) with a declared code and a hint, not a bare Error.',
          ),
        ],
      },
    },
    {
      // API and converted package code throws an ApiError or InvariantError, never a bare Error.
      files: [
        'apps/api/src/**/*.ts',
        'packages/{http-client,os-compat}/src/**/*.ts',
        'packages/eval-contracts/src/platform/{rerun/compose,grading/validate,history/executions.schema,task-admission/resources/profile.schema}.ts',
      ],
      excludeFiles: [...testFiles, '**/*.fixture.ts'],
      rules: {
        'eslint-js/no-restricted-syntax': [
          'error',
          restrictedTypePredicate,
          systemErrorGuardRule,
          reflectRule,
          urlRegexRule,
          bareErrorRule(
            'Throw an ApiError (client-visible failure) or an InvariantError (a Malm bug), not a bare Error.',
          ),
        ],
      },
    },
    {
      // Evaluation failures carry a stable code and a recovery hint; a bug in Malm is an InvariantError.
      files: ['apps/evals/src/**/*.ts'],
      excludeFiles: [...testFiles, '**/*.fixture.ts'],
      rules: {
        'eslint-js/no-restricted-syntax': [
          'error',
          restrictedTypePredicate,
          systemErrorGuardRule,
          reflectRule,
          urlRegexRule,
          bareErrorRule(
            'Throw an EvaluationError (from a catalogue entry) for a failure the user can fix, or an InvariantError for a bug in Malm, not a bare Error.',
          ),
        ],
      },
    },
    {
      files: typescriptFiles,
      excludeFiles: toolingTypeScriptFiles,
      rules: {
        ...zodStrict,
        // Malm does not use zod-compiler, intentionally uses z.unknown() at trust boundaries,
        // and allows short local helper schema names without a *Schema suffix.
        'zod/no-dynamic-schema-value': 'off',
        'zod/no-unknown-schema': 'off',
        'zod/consistent-schema-var-name': 'off',
        // Queued for a dedicated schema cleanup PR (pre-existing violations across legacy schemas).
        'zod/consistent-import': 'off',
        'zod/no-empty-custom-schema': 'off',
        'zod/no-function-scoped-schema': 'off',
        'zod/no-number-schema-with-int': 'off',
        'zod/no-promise-schema': 'off',
        'zod/require-error-message': 'off',
        'typescript/consistent-type-imports': [
          'error',
          { prefer: 'type-imports', fixStyle: 'separate-type-imports' },
        ],
        'malm/no-inline-discriminated-union-variants': 'error',
        'malm/zod-validation': 'error',
        'zod/consistent-schema-output-type-style': ['error', { style: 'infer' }],
        'zod/prefer-enum-over-literal-union': 'error',
      },
    },
    {
      files: [
        'packages/contracts/src/**/*.schema.ts',
        'packages/eval-contracts/src/**/*.schema.ts',
      ],
      rules: { 'malm/schema-derived-types': 'error' },
    },
    {
      files: typescriptFiles,
      excludeFiles: ['**/*.schema.ts', ...toolingTypeScriptFiles],
      rules: { 'malm/zod-schema-file': 'error' },
    },
    {
      files: typescriptFiles,
      excludeFiles: runtimeAssetsAndTooling,
      rules: {
        'typescript/no-unsafe-argument': 'error',
        'typescript/no-unsafe-assignment': 'error',
        'typescript/no-unsafe-call': 'error',
        'typescript/no-unsafe-member-access': 'error',
        'typescript/no-unsafe-return': 'error',
        'typescript/no-unsafe-type-assertion': 'error',
        'typescript/switch-exhaustiveness-check': 'error',
      },
    },
    {
      files: ['apps/evals/src/results/html/**/*.{ts,tsx,js}'],
      excludeFiles: ['**/*.test.*', '**/*.spec.*'],
      rules: {
        'eslint-js/no-restricted-syntax': [
          'error',
          restrictedTypePredicate,
          systemErrorGuardRule,
          reflectRule,
          urlRegexRule,
          reportCopyRule,
        ],
      },
    },
    {
      files: ['apps/evals/src/results/html/**/render-*.ts'],
      excludeFiles: ['**/*.test.*'],
      rules: {
        'eslint-js/no-restricted-syntax': [
          'error',
          restrictedTypePredicate,
          systemErrorGuardRule,
          reflectRule,
          urlRegexRule,
          reportCopyRule,
          {
            selector:
              'CallExpression[callee.type="MemberExpression"][callee.object.type!="ArrayExpression"]:matches([callee.property.name="includes"], [callee.property.value="includes"])',
            message:
              'Do not classify recorded content with includes(). Use structured evidence fields; preserve unknown content as recorded.',
          },
        ],
      },
    },
    {
      files: ['**/*.{js,jsx,mjs,cjs}'],
      rules: {
        'eslint-js/no-restricted-syntax': [
          'error',
          { selector: 'Program', message: 'Project runtime source must be written in TypeScript.' },
        ],
      },
    },
    {
      files: ['apps/**/*.ts'],
      rules: {
        'func-style': [
          'warn',
          'expression',
          { allowArrowFunctions: true, allowTypeAnnotation: false, overrides: {} },
        ],
      },
    },
    {
      // Keep declaration-style functions in relocated existing features.
      files: ['apps/cli/src/web-assess/grade/**/*.ts', 'apps/cli/src/skills/installer/**/*.ts'],
      rules: { 'func-style': 'off' },
    },
    { files: runtimeAssetTypeScriptFiles, rules: { 'func-style': 'off' } },
    {
      // `pnpm lint` checks only changed files, so existing files are fixed when they are touched.
      files: typescriptFiles,
      excludeFiles: [...toolingTypeScriptFiles, ...generatedTypeScriptFiles],
      rules: {
        complexity: ['error', 8],
        'max-depth': ['error', 3],
        'max-params': ['error', 3],
        'max-nested-callbacks': ['error', 3],
        'max-lines': sizeLimit(300),
        'max-lines-per-function': sizeLimit(80),
      },
    },
    {
      files: typescriptFiles,
      // canonical-json.ts owns parseJson, the one sanctioned JSON.parse call.
      excludeFiles: [
        ...testFiles,
        ...toolingTypeScriptFiles,
        'packages/contracts/src/serialization/canonical-json.ts',
      ],
      rules: {
        'no-restricted-properties': [
          'error',
          {
            object: 'JSON',
            property: 'parse',
            message:
              "Use parseJson(text) from '@malm/contracts', then parse the result with a domain Zod schema.",
          },
        ],
      },
    },
    {
      // Prefer a platform built-in to hand-written code. Opinionated style rules stay off.
      files: typescriptFiles,
      rules: { ...unicornRules, ...unicornPluginRules },
    },
    {
      files: testFiles,
      rules: {
        ...vitestRecommended,
        'vitest/prefer-strict-equal': 'error',
        'vitest/no-restricted-matchers': [
          'error',
          {
            toBeDefined:
              'Assert the concrete value with toStrictEqual/toBe instead of toBeDefined.',
            toBeTruthy:
              'Assert the concrete value (for example toBe(true) or toStrictEqual) instead of toBeTruthy.',
            toBeFalsy:
              'Assert the concrete value (for example toBe(false) or toBeNull) instead of toBeFalsy.',
          },
        ],
        // A skipped or unfinished test passes CI without checking anything: open a GitHub issue instead.
        'vitest/no-disabled-tests': 'error',
        'vitest/warn-todo': 'error',
        // Vitest accepts a failure message as the second expect argument.
        'vitest/valid-expect': [
          'error',
          { alwaysAwait: false, asyncMatchers: ['toReject', 'toResolve'], minArgs: 1, maxArgs: 2 },
        ],
        // Request mocks and fake servers assert inside their handlers, outside test blocks.
        'vitest/no-conditional-expect': 'off',
        'vitest/no-standalone-expect': 'off',
        // Test files share the size limits above, with room for fixtures and long scenarios.
        'max-lines': sizeLimit(500),
        'max-lines-per-function': 'off',
        'max-nested-callbacks': 'off',
        'no-restricted-imports': [
          'error',
          {
            paths: ['node:assert', 'node:assert/strict', 'assert', 'assert/strict'].map((name) => ({
              name,
              message:
                'Use Vitest expect for assertions; prefer full-object toStrictEqual and expect.assert for type narrowing.',
            })),
          },
        ],
      },
    },
    {
      files: typescriptFiles,
      rules: { curly: ['error', 'all'], 'no-nested-ternary': 'error' },
    },
  ],
});
