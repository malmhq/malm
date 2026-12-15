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
    // Lint debt allowed during #144: these files carry the step 13 audit fixes and
    // are refactored for structure separately (tracked in #359).
    files: [
      'apps/evals/src/evidence/review/package-evidence.ts',
      'apps/evals/src/evidence/utils/read-evidence-file.ts',
      'apps/evals/src/execution/harbor/record-trial-lifecycle.ts',
      'apps/evals/src/grading/independent/freeze-checks.ts',
      'apps/evals/src/grading/independent/grade-independent-trial.ts',
      // The install-at-start path (#144 step 6): one branch per source kind and one
      // record per interface kind; splitting them further would only add indirection.
      'apps/evals/src/preparation/install/install-plan.ts',
      'apps/evals/src/preparation/install/stage.ts',
      'apps/evals/src/preparation/projects/build-project.ts',
      // The provider flag pushes this task writer one branch past the complexity
      // limit; the file is split with the other step 13 lint work.
      'apps/evals/src/execution/harbor/write-scenario-tasks.ts',
      'apps/evals/src/preparation/runtime/cli-recorder.ts',
      'apps/evals/src/results/analysis/preparation/prepare.ts',
      'apps/evals/src/results/html/components/render-scenario-table.ts',
      'apps/evals/src/results/html/render-html-report.ts',
      'apps/evals/src/results/html/state/report-state.ts',
      'apps/evals/src/results/read-results.ts',
      'apps/evals/src/results/write-result-artifacts.ts',
      'apps/evals/src/review/assigned/prepare.ts',
    ],
    rules: {
      complexity: 'off',
      'max-depth': 'off',
      'max-params': 'off',
      'max-lines': 'off',
      'max-lines-per-function': 'off',
    },
  },
  {
    // Lint debt allowed during #144: the provider sandbox report adds one hook and one
    // branch to the local run and its request reader (tracked in #359).
    files: [
      'apps/evals/src/execution/execute-run.ts',
      'apps/evals/src/execution/harbor/handoff/read-host-requests.ts',
    ],
    rules: {
      complexity: 'off',
      'max-lines': 'off',
      'max-lines-per-function': 'off',
      'max-params': 'off',
    },
  },
  {
    // Lint debt allowed during the connection-to-secret rename (#326): these files already
    // exceed the size limits and only gained a renamed identifier.
    files: [
      'apps/cli/src/api-client/management/evaluation.ts',
      'apps/evals/src/execution/assigned/environment.ts',
    ],
    rules: {
      complexity: 'off',
      'max-lines-per-function': 'off',
      'max-params': 'off',
    },
  },
  {
    // Lint debt allowed during #144: the review and analysis children gain the Docker and
    // provider path without a structural rewrite (tracked in #359).
    files: [
      'apps/evals/src/execution/children/analysis.ts',
      'apps/evals/src/execution/children/bounded-scope.ts',
      'apps/evals/src/execution/children/child-profile.ts',
      'apps/evals/src/execution/children/grading.ts',
      'packages/eval-contracts/src/platform/analysis.schema.ts',
    ],
    rules: {
      complexity: 'off',
      'max-depth': 'off',
      'max-lines': 'off',
    },
  },
  {
    // Lint debt allowed during #144: the reviewer scratch root is added without rewriting
    // the local review runner (tracked in #359).
    files: [
      'apps/evals/src/execution/review/execute-review.ts',
      'apps/evals/src/execution/review/forwarding/lifecycle.ts',
      'apps/evals/src/review/run-trial-attempts.ts',
    ],
    rules: {
      complexity: 'off',
      'max-depth': 'off',
      'max-lines-per-function': 'off',
      'max-params': 'off',
    },
  },
  {
    // Lint debt allowed during #144: the analysis controller gains the local route without
    // a structural rewrite of these files (tracked in #359).
    files: [
      'apps/api/src/evals/analysis/selection.ts',
      'apps/evals/src/results/analysis/bundles/analyze.ts',
    ],
    rules: {
      complexity: 'off',
      'max-params': 'off',
      'max-lines': 'off',
      'max-lines-per-function': 'off',
    },
  },
  {
    // Lint debt allowed during #144: these controller files lose the prepared-image branch and
    // keep their existing size and parameter counts (tracked in #359).
    files: [
      'apps/api/src/evals/executions/controller/preparation/inputs.ts',
      'apps/api/src/evals/results/controller-execution.ts',
    ],
    rules: { complexity: 'off', 'max-params': 'off' },
  },
  {
    // Lint debt allowed during #144: the analysis result readers lose the retired recovery
    // status; their existing complexity and raw JSON reads are fixed separately (tracked in #359).
    files: [
      'apps/api/src/evals/results/http/analysis-state.ts',
      'apps/evals/src/results/analysis/storage.ts',
      'apps/evals/src/results/analysis/tests/analyze.integration.test.ts',
    ],
    rules: { complexity: 'off', 'no-restricted-properties': 'off' },
  },
  {
    // Lint debt allowed during #144: the provider review route is added to the existing saved
    // launch and analysis launch without splitting them (tracked in #359).
    files: [
      'apps/api/src/evals/analysis/controller/launch.ts',
      'apps/api/src/evals/executions/controller/saved/launch.ts',
    ],
    rules: { 'max-lines': 'off' },
  },
  {
    // Lint debt allowed during #144: the size check is added without rewriting this reader.
    files: ['apps/evals/src/evidence/utils/read-evidence-file.ts'],
    rules: { 'no-restricted-properties': 'off' },
  },
  {
    // Lint debt allowed during #144: only the encoded-value list is added to this file.
    files: ['packages/contracts/src/observability/redact.ts'],
    rules: { 'unicorn/prefer-string-replace-all': 'off' },
  },
  {
    // Lint debt allowed during #144: only the seal order is changed in this checkpoint writer
    // (tracked in #359).
    files: ['apps/evals/src/supervision/capture/files.ts'],
    rules: { complexity: 'off', 'max-lines-per-function': 'off' },
  },
  {
    // Lint debt allowed during #144: the main merge brings these files back to their
    // pre-#306 shape, so they carry their old size and complexity debt
    // (tracked in #359).
    files: [
      'apps/api/src/evals/analysis/admission.ts',
      'apps/api/src/evals/analysis/routes.ts',
      'apps/api/src/evals/executions/controller/work.ts',
      'apps/api/src/evals/inputs/service.ts',
      'packages/contracts/src/platform/api-error.ts',
    ],
    rules: {
      complexity: 'off',
      'max-depth': 'off',
      'max-params': 'off',
      'max-nested-callbacks': 'off',
      'max-lines': 'off',
      'max-lines-per-function': 'off',
      'unicorn/prefer-string-replace-all': 'off',
    },
  },
  {
    // Lint debt allowed during #144: the Kubernetes deletion only removes dead code from these
    // files (tracked in #359).
    files: [
      'apps/evals/src/observation/linear/inspector.ts',
      'apps/api/src/evals/analysis/controller.ts',
      'apps/cli/src/server/server-images.ts',
      'apps/evals/src/preparation/docker/containers/engine.ts',
      'apps/evals/src/supervision/controller/files.ts',
      'apps/api/src/observability/telemetry.ts',
      'apps/evals/src/preparation/docker/containers/arguments.ts',
      'packages/eval-contracts/src/platform/grading/validate.ts',
      'packages/eval-contracts/src/platform/preparation/request.ts',
      'packages/eval-contracts/src/platform/rerun/compose.ts',
    ],
    rules: {
      complexity: 'off',
      'max-lines': 'off',
      'max-lines-per-function': 'off',
      'max-params': 'off',
      'no-restricted-properties': 'off',
    },
  },
  {
    // Lint debt allowed during #144: step 14 only removes the headroom metric from this file
    // (tracked in #359).
    files: ['apps/api/src/evals/executions/controller/telemetry.ts'],
    rules: {
      'max-params': 'off',
    },
  },
  {
    // Lint debt allowed during #144: step 14 only removes the stop proof from these files
    // (tracked in #359).
    files: [
      'apps/api/src/evals/executions/history/trials.ts',
      'apps/cli/src/api-client/evals/execution/access.ts',
      'packages/eval-contracts/src/platform/controller/observation-grading.ts',
      'apps/api/src/evals/executions/records.ts',
      'apps/cli/src/api-client/evals/history/evidence.ts',
      'apps/cli/src/api-client/evals/results/context.ts',
      'apps/evals/src/supervision/capture/minimum/recovery.ts',
      'packages/eval-contracts/src/platform/checkpoint.schema.ts',
    ],
    rules: {
      complexity: 'off',
      'max-depth': 'off',
      'max-params': 'off',
      'max-lines-per-function': 'off',
      'no-restricted-syntax': 'off',
    },
  },
  {
    ...vitest.configs.recommended,
    files: testFiles,
    rules: {
      ...vitest.configs.recommended.rules,
      'vitest/prefer-strict-equal': 'error',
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
    // Lint debt allowed during #144 (tracked in #359): the file grew past the test size limit.
    files: ['apps/evals/src/results/interruption/interruption.integration.test.ts'],
    rules: { complexity: 'off', 'max-lines': 'off', 'max-params': 'off' },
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
  {
    // Lint debt allowed during #144: step 14 only removes the analysis lease from this file
    // (tracked in #359).
    files: ['apps/api/src/evals/analysis/controller.ts'],
    rules: {
      complexity: 'off',
      'max-lines': 'off',
      'max-params': 'off',
    },
  },
  {
    // Lint debt allowed during #144: step 14 adds the stale-job requeue test to this existing
    // suite (tracked in #359).
    files: ['tests/flows/execution/actions.integration.test.ts'],
    rules: {
      complexity: 'off',
      'max-params': 'off',
      'max-lines': 'off',
    },
  },
  {
    // Lint debt allowed during #144: these three files keep their pre-existing max-params and
    // complexity debt; only the dead price-catalog, prepared-image and loader wording changes here
    // (tracked in #359).
    files: [
      'apps/api/src/database/client.ts',
      'apps/evals/src/execution/errors.ts',
      'apps/evals/src/preparation/sources/native-executable/inspect-linux-executable.ts',
    ],
    rules: {
      complexity: 'off',
      'max-params': 'off',
    },
  },
  {
    // Existing size and complexity debt in files #363 edits for removed analysis commands
    // (tracked in #359).
    files: [
      'apps/evals/src/results/html/components/render-analysis.ts',
      'tests/flows/analysis/inventory.test.ts',
    ],
    rules: {
      complexity: 'off',
      'max-lines': 'off',
      'max-lines-per-function': 'off',
      'unicorn/prefer-includes': 'off',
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
