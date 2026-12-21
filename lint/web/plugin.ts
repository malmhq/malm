// The malm-web oxlint JS plugin: the web app's own rules, most ported from its Biome GritQL plugins.
import noAbbreviations from './rules/no-abbreviations.ts';
import noArbitraryTailwindValues from './rules/no-arbitrary-tailwind-values.ts';
import noBrowserDialogs from './rules/no-browser-dialogs.ts';
import noComponentHookFactories from './rules/no-component-hook-factories.ts';
import noDelete from './rules/no-delete.ts';
import noCopySeparators from './rules/no-copy-separators.ts';
import noIncludes from './rules/no-includes.ts';
import noInlineSchemaValues from './rules/no-inline-schema-values.ts';
import noReflect from './rules/no-reflect.ts';
import noScrollListener from './rules/no-scroll-listener.ts';
import noUseEffect from './rules/no-use-effect.ts';
import useConstantCase from './rules/use-constant-case.ts';
import useImmutableConstantMaps from './rules/use-immutable-constant-maps.ts';
import usePhosphorIcons from './rules/use-phosphor-icons.ts';

export default {
  meta: { name: 'malm-web' },
  rules: {
    'no-abbreviations': noAbbreviations,
    'no-arbitrary-tailwind-values': noArbitraryTailwindValues,
    'no-browser-dialogs': noBrowserDialogs,
    'no-component-hook-factories': noComponentHookFactories,
    'no-copy-separators': noCopySeparators,
    'no-delete': noDelete,
    'no-includes': noIncludes,
    'no-inline-schema-values': noInlineSchemaValues,
    'no-reflect': noReflect,
    'no-scroll-listener': noScrollListener,
    'no-use-effect': noUseEffect,
    'use-constant-case': useConstantCase,
    'use-immutable-constant-maps': useImmutableConstantMaps,
    'use-phosphor-icons': usePhosphorIcons,
  },
};
