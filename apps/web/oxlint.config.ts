import { defineConfig } from 'oxlint';
import core from 'ultracite/oxlint/core';
import react from 'ultracite/oxlint/react';
import { biomeRules } from '../../lint/web/biome-rules.ts';

const relativeImportMessage =
  "Use the #/ subpath import alias from this workspace's package.json instead of a relative path.";

export default defineConfig({
  extends: [core, react],
  plugins: [
    'eslint',
    'typescript',
    'unicorn',
    'oxc',
    'import',
    'react',
    'react-perf',
    'jsx-a11y',
    'nextjs',
    'jsdoc',
    'promise',
    'node',
    'vitest',
  ],
  jsPlugins: [
    '@shadcn/lint',
    '../../lint/web/plugin.ts',
    '../../lint/web/biome-plugin.ts',
    '../../lint/plugin.ts',
    '../../lint/import-plugin.ts',
    'eslint-plugin-sonarjs',
    'eslint-plugin-better-tailwindcss',
    { name: 'react-hooks-js', specifier: 'eslint-plugin-react-hooks' },
    { name: 'react-js', specifier: 'eslint-plugin-react' },
  ],
  settings: {
    shadcn: {
      ui: '@malmhq/design-system',
      mergeFunctions: ['navigationMenuTriggerStyle'],
      note: 'Use design-system tokens and public component variants.',
    },
    'better-tailwindcss': { entryPoint: 'src/styles/app.css' },
    react: { version: '19' },
  },
  // Biome knew every standard global; the browser app and its Node scripts use both sets.
  env: { builtin: true, es2024: true, browser: true, node: true },
  ignorePatterns: ['**/*.gen.*', 'dist'],
  rules: {
    // Biome's rules, then the options apps/web gave them in biome.jsonc (and Ultracite's, where it set any).
    ...biomeRules,
    'oxc/no-barrel-file': 'off',
    'nextjs/no-img-element': 'off',
    'typescript/no-explicit-any': 'error',
    'typescript/consistent-type-imports': [
      'error',
      { prefer: 'type-imports', fixStyle: 'separate-type-imports' },
    ],
    'import/consistent-type-specifier-style': ['error', 'prefer-top-level'],
    curly: ['error', 'all'],
    'unicorn/filename-case': ['error', { case: 'kebabCase' }],
    'max-lines': ['error', { max: 300, skipBlankLines: false, skipComments: false }],
    'typescript/no-restricted-types': [
      'error',
      { types: { unknown: { message: 'Use a concrete type or validate a domain schema.' } } },
    ],
    'no-restricted-imports': [
      'error',
      {
        patterns: [
          { group: ['./*', '../*', './**', '../**', '.', '..'], message: relativeImportMessage },
        ],
      },
    ],
    // Biome ignores unused names that start with an underscore.
    'no-unused-vars': [
      'error',
      {
        vars: 'all',
        args: 'all',
        caughtErrors: 'all',
        ignoreRestSiblings: true,
        varsIgnorePattern: '^_',
        argsIgnorePattern: '^_',
        caughtErrorsIgnorePattern: '^_',
        destructuredArrayIgnorePattern: '^_',
      },
    ],
    // TanStack Router redirects by throwing redirect(); Biome's useThrowOnlyError allowed calls.
    // Biome's noRestrictedGlobals always bans these two: both read the browser's legacy globals by accident.
    'no-restricted-globals': [
      'error',
      { name: 'event', message: 'Use the event passed to the handler.' },
      { name: 'error', message: 'Use the error passed to the catch block or callback.' },
    ],
    'typescript/only-throw-error': [
      'error',
      { allow: [{ from: 'package', package: '@tanstack/router-core', name: 'Redirect' }] },
    ],
    'sonarjs/cognitive-complexity': ['error', 15],
    complexity: ['error', 15],
    'max-lines-per-function': ['error', { max: 50, skipBlankLines: false, skipComments: false }],
    'max-params': ['error', 4],
    'max-nested-callbacks': ['error', 10],
    'func-style': ['error', 'expression'],
    'typescript/consistent-type-definitions': ['error', 'interface'],
    'jsx-a11y/label-has-associated-control': [
      'error',
      {
        controlComponents: ['Input', 'Select', 'Textarea', 'Checkbox', 'Radio'],
        labelComponents: ['Label'],
      },
    ],
    'jsx-a11y/aria-role': ['error', { ignoreNonDOM: true }],
    // The web app's own rules (the Biome GritQL plugins and the earlier oxlint plugin).
    'malm-web/no-abbreviations': 'error',
    'malm-web/no-arbitrary-tailwind-values': 'error',
    'malm-web/no-browser-dialogs': 'error',
    'malm-web/no-copy-separators': 'error',
    'malm-web/no-includes': 'error',
    'malm-web/no-inline-schema-values': 'error',
    'malm-web/no-reflect': 'error',
    'malm-web/no-scroll-listener': 'error',
    'malm-web/no-use-effect': 'error',
    'malm-web/use-phosphor-icons': 'error',
    'malm/no-oxlint-directives': 'error',
    // The rules apps/web/.oxlintrc.json set before.
    'react-perf/jsx-no-new-array-as-prop': 'error',
    'react-perf/jsx-no-new-object-as-prop': ['error', { nativeAllowList: ['style'] }],
    'react-perf/jsx-no-new-function-as-prop': 'error',
    'shadcn/no-arbitrary-values': ['error', { allow: ['transition-[*]'] }],
    'shadcn/no-inline-styles': 'error',
    'shadcn/no-raw-colors': 'error',
    'shadcn/no-restyle': ['error', { allow: ['layout'] }],
    'shadcn/no-unknown-classes': ['error', { allow: ['not-prose'] }],
    'shadcn/require-static-classes': 'error',
  },
  overrides: [
    {
      // The config imports the rule tables from the repository's lint folder.
      files: ['oxlint.config.ts'],
      rules: { 'no-restricted-imports': 'off' },
    },
    {
      files: ['**/constants.ts', '**/constants/*.ts'],
      rules: {
        'malm-web/use-immutable-constant-maps': 'error',
        'malm-web/use-constant-case': 'error',
        'biome/use-naming-convention': ['error', { skip: ['globalConst', 'objectLiteralMember'] }],
      },
    },
    {
      files: ['**/*.test.tsx'],
      rules: {
        'react-perf/jsx-no-new-array-as-prop': 'off',
        'react-perf/jsx-no-new-function-as-prop': 'off',
        'react-perf/jsx-no-new-object-as-prop': 'off',
      },
    },
    {
      // Ultracite's Biome preset: no cognitive-complexity limit in tests.
      files: ['**/__tests__/**'],
      rules: { 'sonarjs/cognitive-complexity': 'off' },
    },
  ],
});
