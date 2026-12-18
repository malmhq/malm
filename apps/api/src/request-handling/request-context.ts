import type { FastifyRequest } from 'fastify';
import type { ActorPrincipal } from '@malm/contracts';

export type RequestPrincipal = ActorPrincipal & {
  oauth_role?: string;
  member_role?: string;
};

/** Per-request state the listeners' hooks and routes share. */
export type RequestContext = {
  /** When each unfinished request began (performance.now()). */
  started: WeakMap<FastifyRequest, number>;
  principals: WeakMap<FastifyRequest, RequestPrincipal>;
};

export const actorFields = (principal: RequestPrincipal | undefined) => ({
  actor_kind: principal ? principal.actor.kind : 'anonymous',
  actor_id: principal ? principal.actor.id : undefined,
});

declare module 'fastify' {
  // `@fastify/otel` already adds fields to this interface, which turns on excess-property checks for route config.
  interface FastifyContextConfig {
    access?: string;
  }
}
