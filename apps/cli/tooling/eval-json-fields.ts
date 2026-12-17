import { evaluationAuthoringJsonSchema } from '@malm/eval-contracts';
import type { JsonObject, JsonValue } from '@malm/contracts';
import { code, mdxText } from './reference-text.ts';

export type FieldRow = {
  readonly path: string;
  readonly type: string;
  readonly required: boolean;
  readonly description: string;
  readonly rules: readonly string[];
};

export const schemaRoot: JsonValue = evaluationAuthoringJsonSchema();

const asObject = (value: JsonValue | undefined): JsonObject | undefined =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? value : undefined;

const property = (value: JsonValue | undefined, key: string): JsonValue | undefined =>
  asObject(value)?.[key];

const stringProperty = (value: JsonValue | undefined, key: string): string | undefined => {
  const entry = property(value, key);
  return typeof entry === 'string' ? entry : undefined;
};

const arrayProperty = (
  value: JsonValue | undefined,
  key: string,
): readonly JsonValue[] | undefined => {
  const entry = property(value, key);
  return Array.isArray(entry) ? entry : undefined;
};

const stringArray = (value: JsonValue | undefined): string[] =>
  Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : [];

const constantLabel = (value: JsonValue | undefined): string | undefined => {
  if (typeof value === 'string') {
    return value;
  }
  return typeof value === 'number' || typeof value === 'boolean' ? String(value) : undefined;
};

const objectEntries = (value: JsonValue | undefined): Array<[string, JsonValue]> =>
  Object.entries(asObject(value) ?? {});

const dereference = (value: JsonValue | undefined, root: JsonValue): JsonValue | undefined => {
  const reference = stringProperty(value, '$ref');
  if (reference?.startsWith('#/$defs/')) {
    const name = reference.slice('#/$defs/'.length);
    return property(property(root, '$defs'), name) ?? value;
  }
  return value;
};

/** A `$defs` entry that refers to itself, such as the free-form JSON value type. */
const isRecursiveDefinition = (value: JsonValue | undefined): boolean => {
  const reference = stringProperty(value, '$ref');
  if (!reference?.startsWith('#/$defs/')) {
    return false;
  }
  return JSON.stringify(dereference(value, schemaRoot) ?? null).includes(`"${reference}"`);
};

/** The label of a schema that needs no further descent, if it is one. */
const terminalType = (value: JsonValue, seen: ReadonlySet<JsonValue>): string | undefined => {
  if (seen.has(value)) {
    return 'recursive';
  }
  return isRecursiveDefinition(value) ? 'json' : undefined;
};

const literalType = (value: JsonValue): string | undefined => {
  const constant = property(value, 'const');
  if (constant !== undefined) {
    return JSON.stringify(constant);
  }
  return arrayProperty(value, 'enum')
    ?.map((entry) => JSON.stringify(entry))
    .join(' | ');
};

const arrayItems = (value: JsonValue): JsonValue | undefined =>
  property(value, 'type') === 'array' ? property(value, 'items') : undefined;

const arrayLabel = (itemType: string): string =>
  itemType.includes(' ') ? `(${itemType})[]` : `${itemType}[]`;

const plainType = (value: JsonValue): string => {
  const typeValue = property(value, 'type');
  if (Array.isArray(typeValue)) {
    return typeValue.filter((entry): entry is string => typeof entry === 'string').join(' | ');
  }
  const format = stringProperty(value, 'format');
  if (typeValue === 'string' && format) {
    return `string (${format})`;
  }
  return typeof typeValue === 'string' ? typeValue : 'any';
};

const jsonType = (
  value: JsonValue | undefined,
  root: JsonValue,
  seen: ReadonlySet<JsonValue>,
): string => {
  if (value === undefined) {
    return 'any';
  }
  const terminal = terminalType(value, seen);
  if (terminal !== undefined) {
    return terminal;
  }
  const next = new Set(seen).add(value);
  if (stringProperty(value, '$ref')) {
    return jsonType(dereference(value, root), root, next);
  }
  const literal = literalType(value);
  if (literal !== undefined) {
    return literal;
  }
  const variants = arrayProperty(value, 'oneOf') ?? arrayProperty(value, 'anyOf');
  if (variants) {
    return [...new Set(variants.map((variant) => jsonType(variant, root, next)))].join(' | ');
  }
  const items = arrayItems(value);
  return items === undefined ? plainType(value) : arrayLabel(jsonType(items, root, next));
};

/** Defaults and validation rules an author must satisfy, in schema keyword order. */
const schemaRules = (value: JsonValue | undefined): string[] => {
  const rules: string[] = [];
  const defaultValue = property(value, 'default');
  if (defaultValue !== undefined) {
    rules.push(`Default: ${code(JSON.stringify(defaultValue))}.`);
  }
  const pattern = stringProperty(value, 'pattern');
  if (pattern) {
    rules.push(`Pattern: ${code(pattern)}.`);
  }
  const keyPattern = stringProperty(property(value, 'propertyNames'), 'pattern');
  if (keyPattern) {
    rules.push(`Keys match ${code(keyPattern)}.`);
  }
  for (const [keyword, before, after] of [
    ['minimum', 'Must be ≥', ''],
    ['exclusiveMinimum', 'Must be >', ''],
    ['maximum', 'Must be ≤', ''],
    ['exclusiveMaximum', 'Must be <', ''],
    ['maxLength', 'At most', ' characters'],
    ['maxItems', 'At most', ' items'],
  ] as const) {
    const bound = property(value, keyword);
    // Zod adds the safe-integer range to every integer; it is not an authoring rule.
    if (typeof bound === 'number' && Math.abs(bound) < Number.MAX_SAFE_INTEGER) {
      rules.push(`${before} ${String(bound)}${after}.`);
    }
  }
  return rules;
};

const schemaDescription = (value: JsonValue | undefined, root: JsonValue): string =>
  stringProperty(value, 'description') ??
  stringProperty(dereference(value, root), 'description') ??
  '';

const fieldRow = (
  root: JsonValue,
  field: { path: string; schema: JsonValue | undefined; required: boolean },
): FieldRow => ({
  path: field.path,
  type: jsonType(field.schema, root, new Set()),
  required: field.required,
  description: mdxText(schemaDescription(field.schema, root)),
  rules: [...schemaRules(field.schema), ...schemaRules(dereference(field.schema, root))].filter(
    (rule, index, all) => all.indexOf(rule) === index,
  ),
});

const variantLabel = (variant: JsonValue | undefined, index: number): string => {
  const constants = objectEntries(property(variant, 'properties'))
    .map(([, propertySchema]) => property(propertySchema, 'const'))
    .map(constantLabel)
    .filter((value): value is string => value !== undefined);
  if (constants.length === 1) {
    return constants[0] ?? `variant ${String(index + 1)}`;
  }
  const required = stringArray(property(variant, 'required'));
  if (required.length > 0 && required.length <= 3) {
    return required.join('+');
  }
  return `variant ${String(index + 1)}`;
};

/** One child of a schema: the field row it adds, if any, and where to descend next. */
type Step = { row?: FieldRow; schema: JsonValue | undefined; path: string };

const propertySteps = (
  schema: JsonValue,
  properties: JsonObject,
  location: { path: string; root: JsonValue },
): Step[] => {
  const { path, root } = location;
  const required = new Set(stringArray(property(schema, 'required')));
  return Object.entries(properties).map(([key, propertySchema]) => {
    const childPath = path ? `${path}.${key}` : key;
    const row = fieldRow(root, {
      path: childPath,
      schema: propertySchema,
      required: required.has(key),
    });
    return { row, schema: propertySchema, path: childPath };
  });
};

const additionalStep = (schema: JsonValue, path: string, root: JsonValue): Step[] => {
  const additional = asObject(property(schema, 'additionalProperties'));
  if (!additional) {
    return [];
  }
  const childPath = `${path}.*`;
  const row = fieldRow(root, { path: childPath, schema: additional, required: false });
  return [{ row, schema: additional, path: childPath }];
};

const childSteps = (schema: JsonValue, path: string, root: JsonValue): Step[] => {
  const variants = arrayProperty(schema, 'oneOf') ?? arrayProperty(schema, 'anyOf');
  if (variants) {
    return variants.map((variant, index) => ({
      schema: variant,
      path: `${path}[${variantLabel(dereference(variant, root), index)}]`,
    }));
  }
  const items = property(schema, 'items');
  if (property(schema, 'type') === 'array' || items !== undefined) {
    return items === undefined ? [] : [{ schema: items, path: `${path}[]` }];
  }
  const properties = asObject(property(schema, 'properties'));
  return properties
    ? propertySteps(schema, properties, { path, root })
    : additionalStep(schema, path, root);
};

export const collectFieldRows = (root: JsonValue): FieldRow[] => {
  const rows: FieldRow[] = [];
  const descend = (
    raw: JsonValue | undefined,
    path: string,
    seen: ReadonlySet<JsonValue>,
  ): void => {
    if (isRecursiveDefinition(raw)) {
      return;
    }
    const schema = dereference(raw, root);
    if (schema === undefined || seen.has(schema)) {
      return;
    }
    const next = new Set(seen).add(schema);
    for (const step of childSteps(schema, path, root)) {
      if (step.row) {
        rows.push(step.row);
      }
      descend(step.schema, step.path, next);
    }
  };
  descend(root, '', new Set());
  return rows;
};
