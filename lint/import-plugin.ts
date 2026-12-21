// eslint-plugin-import-x rules that oxlint has no native version of, run as a JS plugin under its own
// name. oxlint hands JS plugins their settings as JSON, which cannot carry a resolver object, so the
// TypeScript resolver the ESLint config used is injected here instead.
import { createTypeScriptImportResolver } from 'eslint-import-resolver-typescript';
import { rules } from 'eslint-plugin-import-x';
import type { Context } from '@oxlint/plugins';

const settings = {
  'import-x/resolver-next': [createTypeScriptImportResolver({ project: './tsconfig.base.json' })],
};

const withResolver = (rule: (typeof rules)['no-unresolved' | 'no-extraneous-dependencies']) => ({
  ...rule,
  create: (context: Context) =>
    rule.create(Object.create(context, { settings: { value: settings } })),
});

export default {
  meta: { name: 'import-x-js' },
  rules: {
    'no-unresolved': withResolver(rules['no-unresolved']),
    'no-extraneous-dependencies': withResolver(rules['no-extraneous-dependencies']),
  },
};
