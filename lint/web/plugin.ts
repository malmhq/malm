// The malm-web oxlint JS plugin: the web app's own rules that no lint library offers, including the
// Biome rules apps/web relied on that neither oxlint nor a library implements.
import { definePlugin } from '@oxlint/plugins';
import noAbbreviations from './rules/no-abbreviations.ts';
import noApproximativeNumericConstant from './rules/no-approximative-numeric-constant.ts';
import noComponentHookFactories from './rules/no-component-hook-factories.ts';
import noDynamicNamespaceImportAccess from './rules/no-dynamic-namespace-import-access.ts';
import noEvolvingTypes from './rules/no-evolving-types.ts';
import noExportedImports from './rules/no-exported-imports.ts';
import noFlatMapIdentity from './rules/no-flat-map-identity.ts';
import noImplicitAnyLet from './rules/no-implicit-any-let.ts';
import noMisrefactoredShorthandAssign from './rules/no-misrefactored-shorthand-assign.ts';
import noRedundantDefaultExport from './rules/no-redundant-default-export.ts';
import noShoutyConstants from './rules/no-shouty-constants.ts';
import noStringCaseMismatch from './rules/no-string-case-mismatch.ts';
import noSvgWithoutTitle from './rules/no-svg-without-title.ts';
import noThisInStatic from './rules/no-this-in-static.ts';
import noUnusedTemplateLiteral from './rules/no-unused-template-literal.ts';
import noUselessContinue from './rules/no-useless-continue.ts';
import noUselessStringRaw from './rules/no-useless-string-raw.ts';
import noVoidTypeReturn from './rules/no-void-type-return.ts';
import useConstantCase from './rules/use-constant-case.ts';
import useImageSize from './rules/use-image-size.ts';
import useNamingConvention from './rules/use-naming-convention.ts';
import useSimpleNumberKeys from './rules/use-simple-number-keys.ts';
import useSimplifiedLogicExpression from './rules/use-simplified-logic-expression.ts';
import useSingleJsDocAsterisk from './rules/use-single-js-doc-asterisk.ts';
import useStaticResponseMethods from './rules/use-static-response-methods.ts';
import useTopLevelRegex from './rules/use-top-level-regex.ts';

export default definePlugin({
  meta: { name: 'malm-web' },
  rules: {
    'no-abbreviations': noAbbreviations,
    'no-approximative-numeric-constant': noApproximativeNumericConstant,
    'no-component-hook-factories': noComponentHookFactories,
    'no-dynamic-namespace-import-access': noDynamicNamespaceImportAccess,
    'no-evolving-types': noEvolvingTypes,
    'no-exported-imports': noExportedImports,
    'no-flat-map-identity': noFlatMapIdentity,
    'no-implicit-any-let': noImplicitAnyLet,
    'no-misrefactored-shorthand-assign': noMisrefactoredShorthandAssign,
    'no-redundant-default-export': noRedundantDefaultExport,
    'no-shouty-constants': noShoutyConstants,
    'no-string-case-mismatch': noStringCaseMismatch,
    'no-svg-without-title': noSvgWithoutTitle,
    'no-this-in-static': noThisInStatic,
    'no-unused-template-literal': noUnusedTemplateLiteral,
    'no-useless-continue': noUselessContinue,
    'no-useless-string-raw': noUselessStringRaw,
    'no-void-type-return': noVoidTypeReturn,
    'use-constant-case': useConstantCase,
    'use-image-size': useImageSize,
    'use-naming-convention': useNamingConvention,
    'use-simple-number-keys': useSimpleNumberKeys,
    'use-simplified-logic-expression': useSimplifiedLogicExpression,
    'use-single-js-doc-asterisk': useSingleJsDocAsterisk,
    'use-static-response-methods': useStaticResponseMethods,
    'use-top-level-regex': useTopLevelRegex,
  },
});
