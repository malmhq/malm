import { Readable } from 'node:stream';
import type { FastifyRequest } from 'fastify';
import { ApiError, type Organization } from '@malm/contracts';
import type { createObjectStore } from '@malm/object-storage';
import type { Transaction } from '../../database/connection.ts';
import type { ZodApp } from '../../openapi/openapi.ts';
import { emptyResponseSchema } from '../../openapi/openapi.schema.ts';
import { orgAdminRequired } from '../auth-errors.ts';
import { logoByteLimit, logoContentTypes, logoFormat, logoKey, parseLogoKey } from './logo-file.ts';
import type { OrganizationLogos } from './logo-store.ts';

type LogoRouteOptions = {
  withTenant: <T>(
    request: FastifyRequest,
    work: (client: Transaction, org: Organization) => Promise<T>,
  ) => Promise<T>;
  logos: OrganizationLogos;
  store: ReturnType<typeof createObjectStore>;
  bucket: string;
  principalOf: (request: FastifyRequest) => { oauth_role?: string } | undefined;
};

const path = '/v1/orgs/:orgId/logo';

const organizationOf = (options: LogoRouteOptions, request: FastifyRequest) =>
  options.withTenant(request, (_client, org) => Promise.resolve(org.id));

/** Stores the new object, points the organization at it, then deletes the one it replaced. */
const saveLogo = async (
  { logos, store, bucket }: LogoRouteOptions,
  request: FastifyRequest,
  organizationId: string,
) => {
  const bytes = Buffer.isBuffer(request.body) ? request.body : Buffer.alloc(0);
  const format = logoFormat(bytes);
  if (!format) {
    throw new ApiError({
      status: 415,
      code: 'UNSUPPORTED_MEDIA_TYPE',
      message: 'The logo must be a PNG or SVG file.',
    });
  }
  const discard = async (key: string) => {
    // A leftover object is unreachable once no row names it, so this must not fail the request.
    await store.deleteLogo({ bucket, key }).catch((error: unknown) => {
      request.log.error({ err: error, key }, 'Could not delete an unused logo object.');
    });
  };
  const object = logoKey(organizationId, bytes, format);
  await store.replace({ bucket, ...object }, Readable.from([bytes]));
  let replaced: string | null;
  try {
    replaced = await logos.replace(organizationId, object.key);
  } catch (error) {
    await discard(object.key);
    throw error;
  }
  const previous = parseLogoKey(organizationId, replaced);
  if (previous) {
    await discard(previous.key);
  }
};

/** Its own scope: this route takes the raw bytes, whatever content type they are sent with. */
const uploadRoute = (api: ZodApp, options: LogoRouteOptions) => {
  void api.register((upload, _options, done) => {
    upload.removeAllContentTypeParsers();
    upload.addContentTypeParser('*', { parseAs: 'buffer' }, (_request, body, parsed) => {
      parsed(null, body);
    });
    upload.put(
      path,
      {
        bodyLimit: logoByteLimit,
        config: { access: 'organization_admin' },
        schema: {
          summary: 'Upload the organization logo: PNG or SVG, up to 2 MB.',
          response: { 204: emptyResponseSchema },
        },
      },
      async (request, reply) => {
        if (options.principalOf(request)?.oauth_role !== 'org:admin') {
          throw orgAdminRequired();
        }
        await saveLogo(options, request, await organizationOf(options, request));
        return reply.code(204).send();
      },
    );
    done();
  });
};

/**
 * The organization logo: an admin uploads it, signed-in members read it. An API key principal
 * carries no `oauth_role`, so it can do neither. An SVG can hold script, so the read is sent with
 * a sandbox policy that keeps it from running even when the address is opened directly.
 */
export const organizationLogoRoutes = (api: ZodApp, options: LogoRouteOptions) => {
  const { logos, store, bucket, principalOf } = options;

  api.get(
    path,
    {
      config: { access: 'organization' },
      schema: { summary: 'Read the organization logo.' },
    },
    async (request, reply) => {
      if (!principalOf(request)?.oauth_role) {
        throw orgAdminRequired('Only a signed-in organization member can read the logo.');
      }
      const organizationId = await organizationOf(options, request);
      const logo = parseLogoKey(organizationId, await logos.read(organizationId));
      if (!logo) {
        throw new ApiError({ status: 404, code: 'NOT_FOUND', message: 'No logo.' });
      }
      reply
        .type(logoContentTypes[logo.format])
        .header('Content-Length', logo.bytes)
        .header('X-Content-Type-Options', 'nosniff')
        .header('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox")
        .header('Cross-Origin-Resource-Policy', 'same-site');
      return reply.send(
        await store.readVerified({ bucket, key: logo.key, bytes: logo.bytes, sha256: logo.sha256 }),
      );
    },
  );

  uploadRoute(api, options);
};
