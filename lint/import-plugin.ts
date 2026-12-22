// eslint-plugin-import-x rules oxlint lacks, run as a JS plugin. Settings arrive as JSON, which cannot carry a resolver, so the TypeScript one is injected.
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
