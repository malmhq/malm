// The malm-web oxlint JS plugin: the web app's own rules that no lint library offers.
import noAbbreviations from './rules/no-abbreviations.ts';
import noComponentHookFactories from './rules/no-component-hook-factories.ts';
import useConstantCase from './rules/use-constant-case.ts';

export default {
  meta: { name: 'malm-web' },
  rules: {
    'no-abbreviations': noAbbreviations,
    'no-component-hook-factories': noComponentHookFactories,
    'use-constant-case': useConstantCase,
  },
};
