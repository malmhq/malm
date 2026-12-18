import { z } from 'zod';
import * as contracts from '@malm/contracts';
import { InvariantError, parseJson } from '@malm/contracts';
import * as evalContracts from '@malm/eval-contracts';
import { componentRegistry, generatedSchemasSchema, queryShapeSchema } from './document.schema.ts';
import { routeDescriptions } from './routes.ts';

type Route = { method: string; url: string; access: string };
type JsonSchema = Record<string, unknown>;

const schemaNames = new Map<unknown, string>(
  [...Object.entries(contracts), ...Object.entries(evalContracts)]
    .filter(([name, value]) => name.endsWith('Schema') && value instanceof z.ZodType)
    .map(([name, value]) => [value, name.replace(/Schema$/, '')]),
);

/** Exported schemas become named components; anonymous ones stay inline. */
const components: Record<'input' | 'output', Record<string, z.ZodType>> = { input: {}, output: {} };

/** Zod's JSON Schema without the dialect marker, which OpenAPI 3.1 fixes at the document level. */
const toJson = (schema: z.ZodType, io: 'input' | 'output'): JsonSchema =>
  Object.fromEntries(
    Object.entries(z.toJSONSchema(schema, { io, unrepresentable: 'any' })).filter(
      ([key]) => key !== '$schema',
    ),
  );

const json = (schema: z.ZodType, io: 'input' | 'output'): JsonSchema => {
  const name = schemaNames.get(schema);
  if (name) {
    components[io][name] = schema;
    return { $ref: `#/components/schemas/${name}` };
  }
  return toJson(schema, io);
};

const componentSchemas = () => {
  const schemas: Record<string, JsonSchema> = {};
  for (const io of ['input', 'output'] as const) {
    const registry = componentRegistry();
    for (const [name, schema] of Object.entries(components[io])) {
      registry.add(schema, { id: name });
    }
    // One call per direction, so shared and recursive parts become named components
    // instead of per-schema `$defs` that OpenAPI tools cannot resolve.
    const generated = z.toJSONSchema(registry, {
      io,
      unrepresentable: 'any',
      uri: (id) => `#/components/schemas/${id}`,
    });
    // Parts shared inside one call arrive under `__shared/$defs`; hoist each to a component.
    const { __shared, ...named } = generatedSchemasSchema.parse(
      parseJson(
        JSON.stringify(generated.schemas).replaceAll(
          /#\/components\/schemas\/__shared#\/\$defs\/(\w+)/g,
          `#/components/schemas/$1_${io}`,
        ),
      ),
    );
    const defs = generatedSchemasSchema.parse(__shared?.['$defs'] ?? {});
    const entries = [
      ...Object.entries(named),
      ...Object.entries(defs).map(([name, schema]) => [`${name}_${io}`, schema] as const),
    ];
    for (const [name, schema] of entries) {
      if (name in schemas) {
        throw new InvariantError(`${name} is used as both a request and a response.`);
      }
      schemas[name] = schema;
    }
  }
  return schemas;
};

const queryParameters = (schema: z.ZodType) => {
  const { properties, required } = queryShapeSchema.parse(toJson(schema, 'input'));
  return Object.entries(properties).map(([name, field]) => ({
    name,
    in: 'query',
    required: required.includes(name),
    schema: field,
  }));
};

const pathParameters = (url: string) =>
  [...url.matchAll(/:(\w+)/g)].map(([, name]) => ({
    name,
    in: 'path',
    required: true,
    schema: { type: 'string' },
  }));

const jsonContent = (schema: z.ZodType, io: 'input' | 'output') => ({
  'application/json': { schema: json(schema, io) },
});

/** Wildcard `*` segments are named `wildcard` in OpenAPI paths. */
const openApiPath = (url: string) =>
  url.replaceAll(/:(\w+)/g, '{$1}').replaceAll('*', '{wildcard}');

const security = (access: string) =>
  access === 'public_run'
    ? [{ bearer: [] }, {}]
    : access === 'organization' || access === 'organization_admin' || access === 'identity'
      ? [{ bearer: [] }]
      : [];

const operation = (route: Route) => {
  const key = `${route.method} ${route.url}`;
  const description = routeDescriptions[key];
  if (!description) {
    throw new InvariantError(`No OpenAPI description for ${key}.`);
  }
  const { response } = description;
  const parameters = [
    ...pathParameters(route.url),
    ...(route.url.includes('*')
      ? [{ name: 'wildcard', in: 'path', required: true, schema: { type: 'string' } }]
      : []),
    ...(description.query ? queryParameters(description.query) : []),
  ];
  return {
    summary: description.summary,
    ...(description.note ? { description: description.note } : {}),
    'x-malm-access': route.access,
    security: security(route.access),
    parameters,
    ...(description.body
      ? { requestBody: { required: true, content: jsonContent(description.body, 'input') } }
      : {}),
    responses: {
      [response.status]: {
        description: response.note ?? 'Success.',
        ...(response.schema ? { content: jsonContent(response.schema, 'output') } : {}),
      },
      default: {
        description: 'Error.',
        content: jsonContent(contracts.apiErrorResponseSchema, 'output'),
      },
    },
  };
};

/** The OpenAPI 3.1 description of every `/v1` route, in a stable order. */
export const buildOpenApi = (routes: Route[]) => {
  components.input = {};
  components.output = {};
  const paths: Record<string, Record<string, unknown>> = {};
  const sorted = routes
    .filter((route) => route.url.startsWith('/v1/'))
    .toSorted((a, b) => `${a.url} ${a.method}`.localeCompare(`${b.url} ${b.method}`));
  for (const route of sorted) {
    const path = (paths[openApiPath(route.url)] ??= {});
    path[route.method.toLowerCase()] = operation(route);
  }
  const document = {
    openapi: '3.1.0',
    info: { title: 'Malm API', version: '1' },
    paths,
    components: {
      schemas: componentSchemas(),
      securitySchemes: {
        bearer: {
          type: 'http',
          scheme: 'bearer',
          description:
            'A CLI access token (with `malm-credential-type: oauth`) or an organization API key.',
        },
      },
    },
  };
  return document;
};
