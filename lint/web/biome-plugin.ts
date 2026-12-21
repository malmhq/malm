// Biome lint rules oxlint has no native rule for, ported to oxlint's JS plugin API.
import noApproximativeNumericConstant from './biome/no-approximative-numeric-constant.ts';
import noDynamicNamespaceImportAccess from './biome/no-dynamic-namespace-import-access.ts';
import noEvolvingTypes from './biome/no-evolving-types.ts';
import noExportedImports from './biome/no-exported-imports.ts';
import noFlatMapIdentity from './biome/no-flat-map-identity.ts';
import noImplicitAnyLet from './biome/no-implicit-any-let.ts';
import noMisrefactoredShorthandAssign from './biome/no-misrefactored-shorthand-assign.ts';
import noRedundantDefaultExport from './biome/no-redundant-default-export.ts';
import noShoutyConstants from './biome/no-shouty-constants.ts';
import noStringCaseMismatch from './biome/no-string-case-mismatch.ts';
import noSvgWithoutTitle from './biome/no-svg-without-title.ts';
import noThisInStatic from './biome/no-this-in-static.ts';
import noUnusedTemplateLiteral from './biome/no-unused-template-literal.ts';
import noUselessContinue from './biome/no-useless-continue.ts';
import noUselessStringRaw from './biome/no-useless-string-raw.ts';
import noVoidTypeReturn from './biome/no-void-type-return.ts';
import useImageSize from './biome/use-image-size.ts';
import useNamingConvention from './biome/use-naming-convention.ts';
import useSimpleNumberKeys from './biome/use-simple-number-keys.ts';
import useSimplifiedLogicExpression from './biome/use-simplified-logic-expression.ts';
import useSingleJsDocAsterisk from './biome/use-single-js-doc-asterisk.ts';
import useStaticResponseMethods from './biome/use-static-response-methods.ts';
import useTopLevelRegex from './biome/use-top-level-regex.ts';

export default {
  meta: { name: 'biome' },
  rules: {
    'no-approximative-numeric-constant': noApproximativeNumericConstant,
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
    'use-image-size': useImageSize,
    'use-naming-convention': useNamingConvention,
    'use-simple-number-keys': useSimpleNumberKeys,
    'use-simplified-logic-expression': useSimplifiedLogicExpression,
    'use-single-js-doc-asterisk': useSingleJsDocAsterisk,
    'use-static-response-methods': useStaticResponseMethods,
    'use-top-level-regex': useTopLevelRegex,
  },
};
