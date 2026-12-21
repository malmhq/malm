import { readFileSync } from 'node:fs';

import noInlineDiscriminatedUnionVariantsRule from './eslint/rules/no-inline-discriminated-union-variants.ts';
import schemaDerivedTypesRule from './eslint/rules/schema-derived-types.ts';
import zodSchemaFileRule from './eslint/rules/zod-schema-file.ts';
import zodValidationRule from './eslint/rules/zod-validation.ts';
import eslint from '@eslint/js';
import eslintComments from '@eslint-community/eslint-plugin-eslint-comments/configs';
import vitest from '@vitest/eslint-plugin';
import prettier from 'eslint-config-prettier';
import { createTypeScriptImportResolver } from 'eslint-import-resolver-typescript';
import { importX } from 'eslint-plugin-import-x';
import unicorn from 'eslint-plugin-unicorn';
import zod from 'eslint-plugin-zod';
import globals from 'globals';
import tseslint from 'typescript-eslint';

const typescriptFiles = ['**/*.{ts,tsx,mts,cts}'];
const { exclude: evaluationRunnerStandaloneFiles } = JSON.parse(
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
  'eslint.config.ts',
  'eslint.config.test.ts',
  'vitest.config.ts',
  'vitest.setup.ts',
  'eslint/rules/**/*.ts',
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
const sizeLimit = (max: number) => ['error', { max, skipBlankLines: true, skipComments: true }];
const importResolver = {
  'import-x/resolver-next': [createTypeScriptImportResolver({ project: './tsconfig.base.json' })],
};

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

const reportCopyRule = {
  selector:
    'Literal[value=/·|&middot;|&#0*183;|&#x0*[bB]7;/], TemplateElement[value.cooked=/·|&middot;|&#0*183;|&#x0*[bB]7;/], JSXText[value=/·|&middot;|&#0*183;|&#x0*[bB]7;/]',
  message:
    'Do not use middle-dot separators in report copy. Use layout, separate labels, or a sentence.',
};

export default tseslint.config(
  {
    ignores: [
      '**/dist/**',
      '**/node_modules/**',
      '.data/**',
      '.local/**',
      'output/**',
      'outputs/**',
      'coverage/**',
      // Biome and oxlint lint the web app, in a later task.
      'apps/web/**',
      'fixtures/local-eval-run/*/project/**',
      'experiments/plan-09/runs/**',
      // Mintlify renders these JSX snippets; the repo has no JSX parser.
      'docs/site/snippets/**',
    ],
  },
  {
    linterOptions: {
      reportUnusedDisableDirectives: 'error',
      reportUnusedInlineConfigs: 'error',
    },
  },
  eslintComments.recommended,
  {
    rules: {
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
      // Guardrails agents must not switch off inline; change the rule or the code instead.
      '@eslint-community/eslint-comments/no-restricted-disable': [
        'error',
        '@typescript-eslint/no-unsafe-*',
        '@typescript-eslint/no-explicit-any',
        '@typescript-eslint/consistent-type-assertions',
        '@typescript-eslint/ban-ts-comment',
        'malm/*',
        'zod/*',
        'no-restricted-syntax',
        'no-restricted-properties',
        'complexity',
        'max-*',
      ],
    },
  },
  {
    ...eslint.configs.recommended,
    files: typescriptFiles,
    languageOptions: {
      globals: globals.node,
    },
  },
  {
    ...importX.flatConfigs.recommended,
    files: typescriptFiles,
    ignores: runtimeAssetTypeScriptFiles,
    settings: importResolver,
  },
  {
    ...eslint.configs.recommended,
    files: [
      'apps/evals/src/results/html/report.ts',
      'apps/evals/src/results/html/report-app/report-views.ts',
    ],
    languageOptions: { globals: globals.browser },
  },
  {
    ...importX.flatConfigs.typescript,
    files: typescriptFiles,
    ignores: runtimeAssetTypeScriptFiles,
    settings: importResolver,
  },
  ...tseslint.configs.strictTypeChecked.map((config) => ({
    ...config,
    files: typescriptFiles,
    ignores: [...runtimeAssetTypeScriptFiles, ...toolingTypeScriptFiles],
  })),
  ...tseslint.configs.recommended.map((config) => ({
    ...config,
    files: runtimeAssetTypeScriptFiles,
  })),
  {
    files: typescriptFiles,
    ignores: toolingTypeScriptFiles,
    languageOptions: {
      globals: globals.node,
    },
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/use-unknown-in-catch-callback-variable': 'off',
      '@typescript-eslint/consistent-type-assertions': ['error', { assertionStyle: 'never' }],
      'no-restricted-syntax': ['error', restrictedTypePredicate, systemErrorGuardRule, reflectRule],
    },
  },
  {
    // Every CLI failure reaches people and agents with a stable code and a recovery hint.
    files: ['apps/cli/src/**/*.ts'],
    ignores: [...testFiles, '**/*.fixture.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        restrictedTypePredicate,
        systemErrorGuardRule,
        reflectRule,
        {
          selector: "ThrowStatement > NewExpression[callee.name='Error']",
          message:
            'Throw a CliError (or a cliErrors helper) with a declared code and a hint, not a bare Error.',
        },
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
    ignores: [...testFiles, '**/*.fixture.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        restrictedTypePredicate,
        systemErrorGuardRule,
        reflectRule,
        {
          selector: "ThrowStatement > NewExpression[callee.name='Error']",
          message:
            'Throw an ApiError (client-visible failure) or an InvariantError (a Malm bug), not a bare Error.',
        },
      ],
    },
  },
  {
    // Evaluation failures carry a stable code and a recovery hint; a bug in Malm is an InvariantError.
    files: ['apps/evals/src/**/*.ts'],
    ignores: [...testFiles, '**/*.fixture.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        restrictedTypePredicate,
        systemErrorGuardRule,
        reflectRule,
        {
          selector: "ThrowStatement > NewExpression[callee.name='Error']",
          message:
            'Throw an EvaluationError (from a catalogue entry) for a failure the user can fix, or an InvariantError for a bug in Malm, not a bare Error.',
        },
      ],
    },
  },
  {
    files: typescriptFiles,
    ignores: toolingTypeScriptFiles,
    plugins: {
      malm: {
        rules: {
          'schema-derived-types': schemaDerivedTypesRule,
          'no-inline-discriminated-union-variants': noInlineDiscriminatedUnionVariantsRule,
          'zod-schema-file': zodSchemaFileRule,
          'zod-validation': zodValidationRule,
        },
      },
      zod,
    },
    rules: {
      ...zod.configs.strict.rules,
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
      '@typescript-eslint/consistent-type-imports': [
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
    files: ['packages/contracts/src/**/*.schema.ts', 'packages/eval-contracts/src/**/*.schema.ts'],
    rules: { 'malm/schema-derived-types': 'error' },
  },
  {
    files: typescriptFiles,
    ignores: ['**/*.schema.ts', ...toolingTypeScriptFiles],
    rules: {
      'malm/zod-schema-file': 'error',
    },
  },
  {
    files: typescriptFiles,
    ignores: [...runtimeAssetTypeScriptFiles, ...toolingTypeScriptFiles],
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
  },
  {
    files: typescriptFiles,
    ignores: [...runtimeAssetTypeScriptFiles, ...toolingTypeScriptFiles],
    rules: {
      '@typescript-eslint/no-unsafe-argument': 'error',
      '@typescript-eslint/no-unsafe-assignment': 'error',
      '@typescript-eslint/no-unsafe-call': 'error',
      '@typescript-eslint/no-unsafe-member-access': 'error',
      '@typescript-eslint/no-unsafe-return': 'error',
      '@typescript-eslint/no-unsafe-type-assertion': 'error',
      '@typescript-eslint/switch-exhaustiveness-check': 'error',
    },
  },
  {
    files: ['apps/evals/src/results/html/**/*.{ts,tsx,js}'],
    ignores: ['**/*.test.*', '**/*.spec.*'],
    rules: {
      'no-restricted-syntax': [
        'error',
        restrictedTypePredicate,
        systemErrorGuardRule,
        reflectRule,
        reportCopyRule,
      ],
    },
  },
  {
    files: ['apps/evals/src/results/html/**/render-*.ts'],
    ignores: ['**/*.test.*'],
    rules: {
      'no-restricted-syntax': [
        'error',
        restrictedTypePredicate,
        systemErrorGuardRule,
        reflectRule,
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
      'no-restricted-syntax': [
        'error',
        { selector: 'Program', message: 'Project runtime source must be written in TypeScript.' },
      ],
    },
  },
  {
    files: toolingTypeScriptFiles,
    languageOptions: { parser: tseslint.parser, parserOptions: { projectService: false } },
  },
  {
    files: ['apps/**/*.ts'],
    rules: {
      'func-style': ['warn', 'expression', { allowArrowFunctions: true }],
    },
  },
  {
    // Keep declaration-style functions in relocated existing features.
    files: ['apps/cli/src/web-assess/grade/**/*.ts', 'apps/cli/src/skills/installer/**/*.ts'],
    rules: { 'func-style': 'off' },
  },
  {
    files: runtimeAssetTypeScriptFiles,
    rules: { 'func-style': 'off' },
  },
  {
    // `pnpm lint` checks only changed files, so existing files are fixed when they are touched.
    files: typescriptFiles,
    ignores: [...toolingTypeScriptFiles, ...generatedTypeScriptFiles],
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
    ignores: [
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
    plugins: { unicorn },
    rules: Object.fromEntries(
      [
        'no-for-loop',
        'no-instanceof-builtins',
        'no-new-array',
        'prefer-abort-signal-any',
        'prefer-abort-signal-timeout',
        'prefer-array-find',
        'prefer-array-flat',
        'prefer-array-flat-map',
        'prefer-array-some',
        'prefer-at',
        'prefer-date-now',
        'prefer-includes',
        'prefer-math-trunc',
        'prefer-modern-math-apis',
        'prefer-node-protocol',
        'prefer-number-properties',
        'prefer-object-from-entries',
        'prefer-promise-with-resolvers',
        'prefer-set-has',
        'prefer-string-replace-all',
        'prefer-string-slice',
        'prefer-string-starts-ends-with',
        'prefer-string-trim-start-end',
        'prefer-structured-clone',
        'prefer-url-can-parse',
      ].map((rule) => [`unicorn/${rule}`, 'error']),
    ),
  },
  {
    ...vitest.configs.recommended,
    files: testFiles,
    rules: {
      ...vitest.configs.recommended.rules,
      'vitest/prefer-strict-equal': 'error',
      'vitest/no-restricted-matchers': [
        'error',
        {
          toBeDefined: 'Assert the concrete value with toStrictEqual/toBe instead of toBeDefined.',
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
      'vitest/valid-expect': ['error', { maxArgs: 2 }],
      // Request mocks and fake servers assert inside their handlers, outside test blocks.
      'vitest/no-conditional-expect': 'off',
      'vitest/no-standalone-expect': 'off',
      // Test files share the size limits above, with room for fixtures and long scenarios.
      'max-lines': sizeLimit(500),
      'max-lines-per-function': 'off',
      'max-nested-callbacks': 'off',
    },
  },
  {
    files: testFiles,
    rules: {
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
  prettier,
  {
    files: typescriptFiles,
    rules: {
      curly: ['error', 'all'],
    },
  },
);
