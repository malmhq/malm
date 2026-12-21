import { readFileSync, writeFileSync } from 'node:fs';
import openapiTypescript, { astToString } from 'openapi-typescript';
import ts from 'typescript';

const outputFile = new URL('../src/lib/api-schema.gen.ts', import.meta.url);
const isCheck = process.argv.includes('--check');

// The spec names the recursive JSON value schema `shared_schema0`, `shared_schema1`. The generated
// indexed-access alias references itself, which TypeScript rejects, so both become one `JsonValue` alias.
const recursiveJsonSchema = /^#\/components\/schemas\/shared_schema\d+$/;
const jsonValueAlias =
  'type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };';

const specification = new URL('../../../docs/site/reference/openapi.json', import.meta.url);
const nodes = await openapiTypescript(specification, {
  transform: (_schemaObject, { path }) =>
    recursiveJsonSchema.test(path) ? ts.factory.createTypeReferenceNode('JsonValue') : undefined,
});
const generated = `${jsonValueAlias}\n\n${astToString(nodes)}`;
if (!isCheck) {
  writeFileSync(outputFile, generated);
} else if (readFileSync(outputFile, 'utf8') !== generated) {
  console.error(
    'apps/web/src/lib/api-schema.gen.ts is stale. Run `pnpm --filter @malm/web generate:api`.',
  );
  process.exit(1);
}
