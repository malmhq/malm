// The malm oxlint JS plugin: the repository's own rules.
import noDupeArgs from './rules/no-dupe-args.ts';
import noInlineDiscriminatedUnionVariants from './rules/no-inline-discriminated-union-variants.ts';
import noOctal from './rules/no-octal.ts';
import noOxlintDirectives from './rules/no-oxlint-directives.ts';
import restrictedSyntax from './rules/restricted-syntax.ts';
import schemaDerivedTypes from './rules/schema-derived-types.ts';
import zodSchemaFile from './rules/zod-schema-file.ts';
import zodValidation from './rules/zod-validation.ts';

export default {
  meta: { name: 'malm' },
  rules: {
    'no-dupe-args': noDupeArgs,
    'no-inline-discriminated-union-variants': noInlineDiscriminatedUnionVariants,
    'no-octal': noOctal,
    'no-oxlint-directives': noOxlintDirectives,
    'restricted-syntax': restrictedSyntax,
    'schema-derived-types': schemaDerivedTypes,
    'zod-schema-file': zodSchemaFile,
    'zod-validation': zodValidation,
  },
};
