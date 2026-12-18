import type { z } from 'zod';
import {
  accountIdentitySchema,
  apiKeyCreateSchema,
  apiKeyCreatedSchema,
  apiKeyListSchema,
  organizationSchema,
  sandboxSelectSchema,
  sandboxSettingsSchema,
  secretCreateSchema,
  secretChangeSchema,
  secretListSchema,
  secretMetadataSchema,
  secretOAuthStartReceiptSchema,
  secretOAuthStartSchema,
  secretReplaceSchema,
} from '@malm/contracts';
import {
  evaluationListQuerySchema,
  evaluationListSchema,
  evaluationSchema,
  evaluationUpdateSchema,
  evaluationWriteSchema,
  inputPlanRequestSchema,
  inputReferenceSchema,
  inputUploadPlanSchema,
  publicPublicationSchema,
  publicationCreateSchema,
  publicationListQuerySchema,
  publicationListSchema,
  publicationResourceSchema,
} from '@malm/eval-contracts';

import { executionRouteDescriptions } from './execution-routes.ts';

/**
 * What one route accepts and returns. Routes parse their own input inside the handler, so this
 * table is the one place the public contract is listed; `document.test.ts` fails when a route is
 * missing here or listed here without existing. A response without a schema is a gap: the route
 * returns a body (or bytes) that no shared schema describes.
 */
export type RouteDescription = {
  summary: string;
  query?: z.ZodType;
  body?: z.ZodType;
  /** Success status and the shared schema of its JSON body; no schema means undescribed. */
  response: { status: number; schema?: z.ZodType; note?: string };
  /** A request header that changes the response shape. */
  note?: string;
};

const orgs = '/v1/orgs/:orgId';
const bytes = (status = 200) => ({ status, note: 'Bytes or JSON with no shared schema.' });

const accountRoutes: Record<string, RouteDescription> = {
  'GET /v1/me': {
    summary: 'Read the caller identity.',
    response: { status: 200, schema: accountIdentitySchema },
  },
  'GET /v1/public/oauth-client': {
    summary: 'Read the public OAuth client metadata document.',
    response: { status: 200, note: 'OAuth client metadata; no shared schema.' },
  },
  'GET /v1/secrets/oauth/callback': {
    summary: 'Receive the browser redirect that finishes a secret OAuth authorization.',
    response: { status: 200, note: 'A short HTML page.' },
  },
  [`GET ${orgs}`]: {
    summary: 'Read the organization.',
    response: { status: 200, schema: organizationSchema },
  },

  [`GET ${orgs}/api-keys`]: {
    summary: 'List organization API keys.',
    response: { status: 200, schema: apiKeyListSchema },
  },
  [`POST ${orgs}/api-keys`]: {
    summary: 'Create an organization API key.',
    body: apiKeyCreateSchema,
    response: { status: 201, schema: apiKeyCreatedSchema },
  },
  [`DELETE ${orgs}/api-keys/:keyId`]: {
    summary: 'Revoke an organization API key.',
    response: { status: 204 },
  },

  [`GET ${orgs}/sandbox`]: {
    summary: 'Read the sandbox settings.',
    response: { status: 200, schema: sandboxSettingsSchema },
  },
  [`PUT ${orgs}/sandbox`]: {
    summary: 'Select the sandbox provider.',
    body: sandboxSelectSchema,
    response: { status: 200, schema: sandboxSettingsSchema },
  },

  [`GET ${orgs}/secrets`]: {
    summary: 'List secrets.',
    response: { status: 200, schema: secretListSchema },
  },
  [`POST ${orgs}/secrets`]: {
    summary: 'Create a secret.',
    body: secretCreateSchema,
    response: { status: 201, schema: secretMetadataSchema },
  },
  [`GET ${orgs}/secrets/:secretId`]: {
    summary: 'Read a secret.',
    response: { status: 200, schema: secretMetadataSchema },
  },
  [`PUT ${orgs}/secrets/:secretId`]: {
    summary: 'Replace a secret.',
    body: secretReplaceSchema,
    response: { status: 200, schema: secretMetadataSchema },
  },
  [`DELETE ${orgs}/secrets/:secretId`]: {
    summary: 'Disable a secret.',
    body: secretChangeSchema,
    response: { status: 200, schema: secretMetadataSchema },
  },
  [`POST ${orgs}/secrets/:secretId/oauth/authorize`]: {
    summary: 'Start the OAuth authorization of a secret.',
    body: secretOAuthStartSchema,
    response: { status: 200, schema: secretOAuthStartReceiptSchema },
  },
  [`POST ${orgs}/secrets/:secretId/oauth/poll`]: {
    summary: 'Poll the OAuth authorization of a secret.',
    body: secretOAuthStartSchema,
    response: {
      status: 200,
      note: 'The secret metadata, or the start receipt; no single shared schema.',
    },
  },

  [`GET ${orgs}/evaluations`]: {
    summary: 'List evaluations.',
    query: evaluationListQuerySchema,
    response: { status: 200, schema: evaluationListSchema },
  },
  [`POST ${orgs}/evaluations`]: {
    summary: 'Create an evaluation.',
    body: evaluationWriteSchema,
    response: { status: 201, schema: evaluationSchema },
  },
  [`GET ${orgs}/evaluations/:evaluationId`]: {
    summary: 'Read an evaluation.',
    response: { status: 200, schema: evaluationSchema },
  },
  [`PUT ${orgs}/evaluations/:evaluationId`]: {
    summary: 'Update an evaluation.',
    body: evaluationUpdateSchema,
    response: { status: 200, schema: evaluationSchema },
  },
  [`GET ${orgs}/evaluations/:evaluationId/inputs`]: {
    summary: 'Read the current sealed inputs of an evaluation.',
    response: { status: 200, schema: inputReferenceSchema },
  },
  [`GET ${orgs}/evaluations/:evaluationId/inputs/files/:index`]: {
    summary: 'Download one input file.',
    response: bytes(),
  },
  [`POST ${orgs}/evaluations/:evaluationId/uploads`]: {
    summary: 'Plan an input upload.',
    body: inputPlanRequestSchema,
    response: { status: 201, schema: inputUploadPlanSchema },
  },
  [`GET ${orgs}/uploads/:uploadId`]: {
    summary: 'Read an input upload plan.',
    response: { status: 200, schema: inputUploadPlanSchema },
  },
  [`PUT ${orgs}/uploads/:uploadId/files/:index`]: {
    summary: 'Upload one input file as raw bytes.',
    response: { status: 200, note: '{ uploaded, sha256 }; no shared schema.' },
  },
  [`POST ${orgs}/uploads/:uploadId/complete`]: {
    summary: 'Seal an input upload.',
    response: { status: 200, schema: inputReferenceSchema },
  },

  [`GET ${orgs}/publications`]: {
    summary: 'List publications.',
    query: publicationListQuerySchema,
    response: { status: 200, schema: publicationListSchema },
  },
  [`POST ${orgs}/publications`]: {
    summary: 'Publish a definition or report.',
    body: publicationCreateSchema,
    response: { status: 200, note: '{ request_id, phase }; no shared schema.' },
  },
  [`GET ${orgs}/publications/:publicationId`]: {
    summary: 'Read a publication.',
    response: { status: 200, schema: publicationResourceSchema },
  },
  [`DELETE ${orgs}/publications/:publicationId`]: {
    summary: 'Withdraw a publication.',
    response: { status: 200, schema: publicationResourceSchema },
  },
  'GET /v1/public/publications/:slug': {
    summary: 'Read a public publication.',
    response: { status: 200, schema: publicPublicationSchema },
  },
  'GET /v1/public/publications/:slug/files/*': {
    summary: 'Download one public publication file.',
    response: bytes(),
  },
};

export const routeDescriptions = { ...accountRoutes, ...executionRouteDescriptions };
