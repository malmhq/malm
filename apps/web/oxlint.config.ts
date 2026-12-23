import { defineConfig } from 'oxlint';
import { z } from 'zod';
import core from 'ultracite/oxlint/core';
import react from 'ultracite/oxlint/react';
// The package's exports hide its package.json, so read it through the node_modules link.
import designSystemManifest from './node_modules/@malmhq/design-system/package.json' with { type: 'json' };
import { biomeRules } from '../../lint/web/biome-equivalents.ts';

const separatorMessage =
  'Do not use em-dash or middle-dot separators in copy. Rewrite the sentence.';
const includesMessage =
  'Do not classify content with includes(). Use structured domain fields instead.';
const useEffectMessage =
  'useEffect and useLayoutEffect are banned. Derive during render, use useSyncExternalStore, or attach work to a ref callback or an event handler.';
const literalMessage = 'Use a named constant for schema literal values.';
const enumMessage = 'Use a named constant for schema enum values.';
const schemaCall = (method: string) =>
  `CallExpression[callee.type='MemberExpression'][callee.computed=false][callee.property.name='${method}']`;
const designSystemManifestSchema = z.object({ dependencies: z.record(z.string(), z.string()) });
const iconMessage = 'Use Phosphor icons (@phosphor-icons/react) for every icon.';
const missingComponentHint =
  'Missing a component or variant? Open an issue in malmhq/product-applications to add it to the design system.';
const designSystemMessage = `Import UI components from @malmhq/design-system; it wraps this library with the Malm styles. ${missingComponentHint}`;
const iconLibraries = ['lucide-react', '@radix-ui/react-icons', 'react-icons', '@heroicons/react'];
const iconPackages = new Set(['@phosphor-icons/react', ...iconLibraries]);
// Screens use the design system's components, not the libraries it is built on; read from its package.json so the list follows upgrades.
const designSystemLibraries = Object.keys(
  designSystemManifestSchema.parse(designSystemManifest).dependencies,
).filter((name) => !iconPackages.has(name));
// Native elements the design system has a component for.
const designSystemElements = {
  button: 'Button',
  input: 'InputGroupInput or Switch',
  select: 'Select',
  dialog: 'Dialog',
} as const;

// The web app's own bans, as ESLint's no-restricted-syntax selectors (were Biome GritQL plugins).
const restrictedSyntax = [
  {
    selector: 'Literal[regex.pattern=/https?[?]?:/]',
    message: 'Do not read or check a URL with a regular expression. Use URL.',
  },
  { selector: 'Literal[value=/[\\u2014\\u00B7]/u]', message: separatorMessage },
  { selector: 'TemplateElement[value.raw=/[\\u2014\\u00B7]/u]', message: separatorMessage },
  { selector: 'JSXText[value=/[\\u2014\\u00B7]/u]', message: separatorMessage },
  {
    selector:
      "CallExpression[arguments.length=1] > MemberExpression.callee[property.name='includes']",
    message: includesMessage,
  },
  {
    selector:
      "CallExpression[arguments.length=1] > MemberExpression.callee[property.value='includes']",
    message: includesMessage,
  },
  {
    selector:
      "UnaryExpression[operator='delete'][argument.type=/^(?:MemberExpression|ChainExpression)$/]",
    message: 'Do not use `delete`. Build a new object without the property, or use a Map.',
  },
  {
    selector: "CallExpression[callee.property.name='addEventListener'][arguments.0.value='scroll']",
    message:
      'Do not listen to scroll events. Use IntersectionObserver or CSS scroll-driven animations.',
  },
  {
    selector:
      "CallExpression[callee.property.name='addEventListener'][arguments.0.type='TemplateLiteral'][arguments.0.expressions.length=0][arguments.0.quasis.0.value.cooked='scroll']",
    message:
      'Do not listen to scroll events. Use IntersectionObserver or CSS scroll-driven animations.',
  },
  {
    selector: 'CallExpression > Identifier.callee[name=/^use(?:Layout)?Effect$/]',
    message: useEffectMessage,
  },
  {
    selector:
      'CallExpression > MemberExpression.callee[computed=false] > Identifier.property[name=/^use(?:Layout)?Effect$/]',
    message: useEffectMessage,
  },
  {
    selector: `${schemaCall('literal')} > :matches(Literal, TemplateLiteral, ArrayExpression).arguments:first-child`,
    message: literalMessage,
  },
  {
    selector: `${schemaCall('literal')} > .arguments:first-child :matches(Literal, TemplateLiteral, ArrayExpression)`,
    message: literalMessage,
  },
  {
    selector: `${schemaCall('enum')} > :matches(ArrayExpression, ObjectExpression).arguments:first-child`,
    message: enumMessage,
  },
  {
    selector: `${schemaCall('enum')} > .arguments:first-child :matches(ArrayExpression, ObjectExpression)`,
    message: enumMessage,
  },
  {
    selector: 'TSEnumDeclaration:not([declare=true])',
    message: 'Use a union of string literals or an `as const` object instead of an enum.',
  },
  ...Object.entries(designSystemElements).map(([element, component]) => ({
    selector: `JSXOpeningElement > JSXIdentifier.name[name='${element}']`,
    message: `Use ${component} from @malmhq/design-system instead of a native <${element}>. ${missingComponentHint}`,
  })),
];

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
    '../../lint/import-plugin.ts',
    '../../lint/eslint-core.ts',
    { name: 'react-x', specifier: '@eslint-react/eslint-plugin' },
    { name: 'n-js', specifier: 'eslint-plugin-n' },
    { name: 'unicorn-js', specifier: 'eslint-plugin-unicorn' },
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
    'no-nested-ternary': 'error',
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
          {
            group: [
              ...designSystemLibraries.map((name) => `${name}/*`),
              '@radix-ui/*',
              '!@radix-ui/react-icons',
            ],
            message: designSystemMessage,
          },
        ],
        paths: [
          ...iconLibraries.map((name) => ({ name, message: iconMessage })),
          ...designSystemLibraries.map((name) => ({ name, message: designSystemMessage })),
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
      {
        name: 'Reflect',
        message: 'Do not use Reflect. Validate untrusted values with a domain schema.',
      },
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
    // Arbitrary Tailwind values: shadcn/no-arbitrary-values below. Native dialogs: no-alert.
    'malm-web/no-abbreviations': 'error',
    'eslint-js/no-restricted-syntax': ['error', ...restrictedSyntax],
    // An oxlint-* directive would skip the eslint-comments checks; write eslint-disable with a reason.
    'no-warning-comments': [
      'error',
      { terms: ['oxlint-disable', 'oxlint-enable'], location: 'start' },
    ],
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
        'eslint-js/no-restricted-syntax': [
          'error',
          ...restrictedSyntax,
          {
            selector: 'VariableDeclarator > ObjectExpression.init',
            message: 'Constant maps must use as const.',
          },
          {
            selector:
              'VariableDeclarator > TSSatisfiesExpression.init > ObjectExpression.expression',
            message: 'Constant maps must use as const.',
          },
        ],
        'malm-web/use-constant-case': 'error',
        'malm-web/use-naming-convention': [
          'error',
          { skip: ['globalConst', 'objectLiteralMember'] },
        ],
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
