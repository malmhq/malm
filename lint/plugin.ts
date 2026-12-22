// The malm oxlint JS plugin: the repository's own rules.
import commentSize from './rules/comment-size.ts';
import noInlineDiscriminatedUnionVariants from './rules/no-inline-discriminated-union-variants.ts';
import schemaDerivedTypes from './rules/schema-derived-types.ts';
import zodSchemaFile from './rules/zod-schema-file.ts';
import zodValidation from './rules/zod-validation.ts';

export default {
  meta: { name: 'malm' },
  rules: {
    'comment-size': commentSize,
    'no-inline-discriminated-union-variants': noInlineDiscriminatedUnionVariants,
    'schema-derived-types': schemaDerivedTypes,
    'zod-schema-file': zodSchemaFile,
    'zod-validation': zodValidation,
  },
};
