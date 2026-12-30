import fastifySwagger from '@fastify/swagger';
import type {
  FastifyBaseLogger,
  FastifySchemaCompiler,
  FastifySerializerCompiler,
  FastifyInstance,
  RawReplyDefaultExpression,
  RawRequestDefaultExpression,
  RawServerDefault,
} from 'fastify';
import {
  createJsonSchemaTransform,
  jsonSchemaTransform,
  jsonSchemaTransformObject,
} from 'fastify-type-provider-zod';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import * as contracts from '@malm/contracts';
import { parseJson } from '@malm/contracts';
import * as evalContracts from '@malm/eval-contracts';
import { routeAccessSchema } from '../request-handling/request.schema.ts';
import {
  generatedDocumentSchema,
  queryRegistry,
  responseMapSchema,
  sharedSchemasSchema,
} from './openapi.schema.ts';

/** A Fastify instance whose route schemas are Zod schemas. */
export type ZodApp = FastifyInstance<
  RawServerDefault,
  RawRequestDefaultExpression,
  RawReplyDefaultExpression,
  FastifyBaseLogger,
  ZodTypeProvider
>;

/**
 * The ZodError itself fails the request, so an invalid request answers with the same code and
 * `details` as a handler that parses its own input.
 */
export const validatorCompiler: FastifySchemaCompiler<z.ZodType> =
  ({ schema }) =>
  (data) => {
    const result = schema.safeParse(data);
    return result.success ? { value: result.data } : { error: result.error };
  };

/** Response schemas describe the contract; handlers already return parsed bodies. */
export const serializerCompiler: FastifySerializerCompiler<z.ZodType> = () => (data) =>
  JSON.stringify(data);

const exportedNames = new Map<unknown, string>(
  [...Object.entries(contracts), ...Object.entries(evalContracts)]
    .filter(([name, value]) => name.endsWith('Schema') && value instanceof z.ZodType)
    .map(([name, value]) => [value, name.replace(/Schema$/, '')]),
);

/** A route's exported body and response schemas become named components; others stay inline. */
const nameSchema = (schema: unknown) => {
  const id = exportedNames.get(schema);
  if (id && schema instanceof z.ZodType && z.globalRegistry.get(schema)?.id === undefined) {
    z.globalRegistry.add(schema, { ...z.globalRegistry.get(schema), id });
  }
};

const security = (access: string) => {
  if (access === 'public_run') {
    return [{ bearer: [] }, { sessionCookie: [] }, {}];
  }
  return access === 'organization' || access === 'organization_admin' || access === 'identity'
    ? [{ bearer: [] }, { sessionCookie: [] }]
    : [];
};

/** Swagger expands query schemas into parameters and cannot follow a named schema's `$ref`. */
const unnamedTransform = createJsonSchemaTransform({ schemaRegistry: queryRegistry });

const transform: typeof jsonSchemaTransform = (input) => {
  if (!input.url.startsWith('/v1/')) {
    return { schema: { hide: true }, url: input.url };
  }
  const { access } = routeAccessSchema.parse(input.route.config);
  const response = {
    default: contracts.apiErrorResponseSchema,
    ...responseMapSchema.optional().parse(input.schema.response),
  };
  nameSchema(input.schema.body);
  Object.values(response).forEach(nameSchema);
  const { schema, url } = jsonSchemaTransform({
    ...input,
    schema: { ...input.schema, querystring: undefined, response },
  });
  const { schema: query } = unnamedTransform({
    ...input,
    schema: { querystring: input.schema.querystring },
  });
  const responses = responseMapSchema.parse(schema['response']);
  return {
    schema: {
      ...schema,
      ...query,
      // A route with no response schema still answers; swagger would list only the error.
      response: Object.keys(responses).some((status) => status.startsWith('2'))
        ? responses
        : { 200: { description: 'Success.' }, ...responses },
      'x-malm-access': access,
      security: security(access),
    },
    url,
  };
};

const sharedRef = '#/components/schemas/__shared#/$defs/';

/**
 * Two fixes to what the generator emits: the `*` URL segment is named `{*}`, which path templates
 * and API reference tools reject, and parts shared inside one schema sit under a `__shared`
 * component that `$ref` cannot point into, so each becomes a component of its own.
 */
const transformObject: typeof jsonSchemaTransformObject = (input) => {
  const document = generatedDocumentSchema.parse(
    parseJson(
      JSON.stringify(jsonSchemaTransformObject(input))
        .replaceAll('{*}', '{wildcard}')
        .replaceAll('"name":"*"', '"name":"wildcard"')
        .replaceAll(sharedRef, '#/components/schemas/shared_'),
    ),
  );
  const { __shared, ...schemas } = document.components.schemas;
  const shared = Object.entries(sharedSchemasSchema.parse(__shared)?.$defs ?? {});
  return {
    ...document,
    components: {
      ...document.components,
      schemas: {
        ...schemas,
        ...Object.fromEntries(shared.map(([name, def]) => [`shared_${name}`, def])),
      },
    },
  };
};

/** Collects the `/v1` routes registered after it into an OpenAPI 3.1 document: `app.swagger()`. */
export const registerOpenApi = async (app: FastifyInstance) => {
  await app.register(fastifySwagger, {
    openapi: {
      openapi: '3.1.0',
      info: { title: 'Malm API', version: '1' },
      components: {
        securitySchemes: {
          bearer: {
            type: 'http',
            scheme: 'bearer',
            description:
              'A CLI access token (with `malm-credential-type: oauth`) or an organization API key.',
          },
          sessionCookie: {
            type: 'apiKey',
            in: 'cookie',
            name: 'better-auth.session_token',
            description:
              "The Better Auth browser session cookie, set by signing in at `/api/auth/*`. Over HTTPS the cookie name has a `__Secure-` prefix. Accepted only from the configured web app origin, or from the API's own origin when it serves the web app.",
          },
        },
      },
    },
    transform,
    transformObject,
  });
};
