// The malm oxlint JS plugin: the repository's own rules.
import noInlineDiscriminatedUnionVariants from './rules/no-inline-discriminated-union-variants.ts';
import noRawSql from './rules/no-raw-sql.ts';
import schemaDerivedTypes from './rules/schema-derived-types.ts';
import zodSchemaFile from './rules/zod-schema-file.ts';
import zodValidation from './rules/zod-validation.ts';

export default {
  meta: { name: 'malm' },
  rules: {
    'no-inline-discriminated-union-variants': noInlineDiscriminatedUnionVariants,
    'no-raw-sql': noRawSql,
    'schema-derived-types': schemaDerivedTypes,
    'zod-schema-file': zodSchemaFile,
    'zod-validation': zodValidation,
  },
};
