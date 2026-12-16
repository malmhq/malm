import { join, resolve } from 'node:path';
import { InvariantError, parseJson } from '@malm/contracts';
import {
  controllerProviderRuntimeReplySchema,
  controllerProviderRuntimeRequestSchema,
} from '@malm/eval-contracts';
import { LinearObservationError } from '../observation.ts';
import { saveControllerFact } from '../state.ts';
import type { RuntimeMember } from './members.ts';
import { grantProviderTrial } from './provider.ts';
import { stopMember } from './session.ts';
import type { RuntimeSession } from './session.ts';

/** Whether the member may keep running: neither it nor its session was cancelled. */
const memberLive = (session: RuntimeSession, member: RuntimeMember) =>
  !member.cancel.signal.aborted && !session.cancellation.signal.aborted;

type CompletedRequest = Extract<
  ReturnType<typeof controllerProviderRuntimeRequestSchema.parse>,
  { event: 'trial_completed' }
>;
type StartRequest = Extract<
  ReturnType<typeof controllerProviderRuntimeRequestSchema.parse>,
  { event: 'trial_start' }
>;

/** The completion names the member's own running sandbox. */
const completionMatches = (
  member: RuntimeMember,
  { harbor_trial_id: harborTrialId }: CompletedRequest,
) => member.harborTrialId === harborTrialId;

/** The start grant a completion must match: an open grant for this member's sandbox. */
const matchingStartGrant = (member: RuntimeMember, request: CompletedRequest) => {
  const granted = member.granted;
  const closed = !granted || member.completed || member.denied;
  if (closed || !completionMatches(member, request)) {
    throw new InvariantError('Runtime completion has no matching start grant.');
  }
  return granted;
};

const recordMemberCompletion = async (
  session: RuntimeSession,
  member: RuntimeMember,
  request: CompletedRequest,
) => {
  const { config } = session;
  const { scope, root } = member;
  matchingStartGrant(member, request);
  member.completed = true;
  await saveControllerFact(join(root, 'runtime-member-completed.json'), {
    scope,
    harbor_trial_id: request.harbor_trial_id,
    artifact_sha256: config.CONTROLLER_RUNTIME_SHA256,
    result: {
      execution_id: scope.execution_id,
      resources: request.resources,
      status: 'completed',
    },
  });
  return controllerProviderRuntimeReplySchema.parse({
    protocol: 'controller_provider_v1',
    request_id: request.request_id,
    status: 'recorded',
  });
};

const assertOwnedHarborDirectory = (
  session: RuntimeSession,
  { scope }: RuntimeMember,
  request: StartRequest,
) => {
  const native = resolve(request.harbor_directory);
  if (
    native !==
    join(
      session.assignment.assignment.directory,
      'trials',
      scope.trial_id,
      'attempts',
      String(scope.attempt),
      'evidence',
      'harbor',
      `${scope.trial_id}__a${String(scope.attempt)}`,
    )
  ) {
    throw new InvariantError('Runtime placement differs from its owned trial.');
  }
};

/** A refused or cancelled launch is an intentional denial. Its own path records the outcome. */
const deniedPlacement = (member: RuntimeMember, error: unknown) => {
  if (member.cancel.signal.aborted) {
    return null;
  }
  if (error instanceof LinearObservationError) {
    return null;
  }
  throw error;
};

const placeMember = (session: RuntimeSession, member: RuntimeMember, request: StartRequest) => {
  const { pool, provider } = session;
  const launch = member.launch;
  if (!launch || !('sandbox' in request)) {
    throw new InvariantError(
      'A provider launch was not recorded before Harbor started its sandbox.',
    );
  }
  if (request.sandbox.kind !== provider.name) {
    throw new InvariantError('The runtime reported a sandbox from a different provider.');
  }
  const signal = AbortSignal.any([session.cancellation.signal, member.cancel.signal]);
  const assertLive = () => {
    signal.throwIfAborted();
  };
  return grantProviderTrial({
    pool,
    scope: member.scope,
    launch,
    report: request.sandbox,
    assertLive,
  }).catch((error: unknown) => deniedPlacement(member, error));
};

/** Apply a start grant, or stop the member that was cancelled while it was placing. */
const deliverGrant = (
  session: RuntimeSession,
  member: RuntimeMember,
  granted: RuntimeMember['granted'],
) => {
  if (!granted) {
    return;
  }
  member.granted = granted;
  if (!memberLive(session, member)) {
    stopMember(session, member);
    return;
  }
  session.providerStarted?.();
};

const startReply = (member: RuntimeMember, request: StartRequest) => {
  const recorded = member.granted !== undefined && !member.denied;
  return controllerProviderRuntimeReplySchema.parse({
    protocol: 'controller_provider_v1',
    request_id: request.request_id,
    ...(recorded ? { status: 'recorded' } : { status: 'denied', reason: 'unavailable' }),
  });
};

const startMember = async (
  session: RuntimeSession,
  member: RuntimeMember,
  request: StartRequest,
) => {
  if (member.requested) {
    throw new InvariantError('Unexpected duplicate runtime placement request.');
  }
  member.requested = true;
  member.harborTrialId = request.harbor_trial_id;
  assertOwnedHarborDirectory(session, member, request);
  const granted = memberLive(session, member) ? await placeMember(session, member, request) : null;
  deliverGrant(session, member, granted ?? undefined);
  member.denied = !granted || member.cancel.signal.aborted;
  session.cancellation.signal.throwIfAborted();
  return startReply(member, request);
};

const handleRuntimeRequest = async (session: RuntimeSession, line: string) => {
  session.cancellation.signal.throwIfAborted();
  const request = controllerProviderRuntimeRequestSchema.parse(parseJson(line));
  const member = session.members.get(request.trial_id);
  if (!member || member.scope.attempt !== request.attempt) {
    throw new InvariantError('Runtime request differs from its owned attempt.');
  }
  return request.event === 'trial_completed'
    ? recordMemberCompletion(session, member, request)
    : startMember(session, member, request);
};

/** Handle one runtime request line; a failed request fails the whole runtime. */
export const dispatchRuntimeRequest = (session: RuntimeSession, line: string) => {
  const handler = handleRuntimeRequest(session, line);
  session.handlers.add(handler);
  void handler.then(
    () => session.handlers.delete(handler),
    (error: unknown) => {
      session.handlers.delete(handler);
      session.fail(error);
    },
  );
  return handler;
};
