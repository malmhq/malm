import { format } from 'prettier';
import { isJsonObject, jsonObjectSchema, type JsonValue } from '@malm/contracts';
import { evaluationAuthoringJsonSchema, evaluationSchemaUrl } from '@malm/eval-contracts';

const fileReference = {
  type: 'object',
  description:
    'Takes the value from a file beside eval.json: its text without one final line ending, or with pointer the string or number at that RFC 6901 JSON pointer.',
  properties: { $file: { type: 'string' }, pointer: { type: 'string' } },
  required: ['$file'],
  additionalProperties: false,
};

/** Lets every free string also be written as a file reference. */
const withFileReferences = (node: JsonValue, key = ''): JsonValue => {
  if (Array.isArray(node)) {
    return node.map((item) => withFileReferences(item));
  }
  if (!isJsonObject(node) || key === 'propertyNames') {
    return node;
  }
  const next = Object.fromEntries(
    Object.entries(node).map(([name, value]) => [name, withFileReferences(value, name)]),
  );
  // A const picks the variant of a choice, so it stays literal.
  return next['type'] === 'string' && next['const'] === undefined
    ? { anyOf: [next, { $ref: '#/$defs/fileReference' }] }
    : next;
};

const authoringSchema = () => {
  const schema = evaluationAuthoringJsonSchema();
  const wrapped = jsonObjectSchema.parse(withFileReferences(schema));
  const $defs = jsonObjectSchema.parse(wrapped['$defs'] ?? {});
  return { ...wrapped, $defs: { ...$defs, fileReference } };
};

/** The eval.json JSON Schema, shared by the CLI artifact and the docs site. */
export const renderEvalSetupSchema = async (): Promise<string> =>
  format(
    JSON.stringify({
      $id: evaluationSchemaUrl,
      ...authoringSchema(),
    }),
    { parser: 'json', printWidth: 100 },
  );
