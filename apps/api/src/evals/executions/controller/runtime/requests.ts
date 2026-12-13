import { join, resolve } from 'node:path';
import { ApiError, parseJson } from '@malm/contracts';
import {
  controllerProviderRuntimeReplySchema,
  controllerProviderRuntimeRequestSchema,
  controllerRuntimeReplySchema,
  controllerRuntimeRequestSchema,
} from '@malm/eval-contracts';
import type {
  ControllerProviderRuntimeRequest,
  ControllerRuntimeRequest,
} from '@malm/eval-contracts';
import { LinearObservationError } from '../observation.ts';
import { saveControllerFact } from '../state.ts';
import { leaseLive } from './member-lease.ts';
import type { RuntimeMember } from './members.ts';
import { placeControllerTrial } from './placement.ts';
import { grantProviderTrial } from './provider.ts';
import { stopMember, stopPlacement } from './session.ts';
import type { RuntimeSession } from './session.ts';

type CompletedRequest = Extract<
  ControllerRuntimeRequest | ControllerProviderRuntimeRequest,
  { event: 'trial_completed' }
>;
type StartRequest = Extract<
  ControllerRuntimeRequest | ControllerProviderRuntimeRequest,
  { event: 'trial_start' }
>;

const harborPodName = (harborTrialId: string) => 'trial-' + harborTrialId.replaceAll('-', '');

/** The completion names the member's own running sandbox. */
const completionMatches = (
  { group, compute, provider }: RuntimeSession,
  member: RuntimeMember,
  { harbor_trial_id: harborTrialId }: CompletedRequest,
) => {
  if (provider) {
    return member.harborTrialId === harborTrialId;
  }
  const granted = member.granted;
  const placement = granted && 'placement' in granted ? granted.placement : undefined;
  if (!group && !compute) {
    return false;
  }
  return placement?.intent.pod_name === harborPodName(harborTrialId);
};

/** The start grant a completion must match: an open grant for this member's sandbox. */
const matchingStartGrant = (
  session: RuntimeSession,
  member: RuntimeMember,
  request: CompletedRequest,
) => {
  const granted = member.granted;
  const closed = !granted || member.completed || member.denied;
  if (closed || !completionMatches(session, member, request)) {
    throw new Error('Runtime completion has no matching start grant.');
  }
  return granted;
};

const recordMemberCompletion = async (
  session: RuntimeSession,
  member: RuntimeMember,
  request: CompletedRequest,
) => {
  const { config, group } = session;
  const { scope, root } = member;
  const granted = matchingStartGrant(session, member, request);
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
  if (group && session.compute) {
    void stopPlacement(session, member, granted).catch(session.fail);
  }
  return session.provider
    ? controllerProviderRuntimeReplySchema.parse({
        protocol: 'controller_provider_v1',
        request_id: request.request_id,
        status: 'recorded',
      })
    : controllerRuntimeReplySchema.parse({
        protocol: 'controller_kubernetes_v1',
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
    throw new Error('Runtime placement differs from its owned trial.');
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
  if (error instanceof ApiError && error.code === 'ATTEMPT_NOT_STARTABLE') {
    return null;
  }
  throw error;
};

const placeMember = (session: RuntimeSession, member: RuntimeMember, request: StartRequest) => {
  const { config, pool, compute, provider } = session;
  if (provider) {
    const launch = member.launch;
    if (!launch || !('sandbox' in request)) {
      throw new Error('A provider launch was not recorded before Harbor started its sandbox.');
    }
    const signal = AbortSignal.any([session.cancellation.signal, member.cancel.signal]);
    const assertLease = () => {
      leaseLive(session, member);
      signal.throwIfAborted();
    };
    return grantProviderTrial({
      pool,
      scope: member.scope,
      launch,
      report: request.sandbox,
      assertLease,
    }).catch((error: unknown) => deniedPlacement(member, error));
  }
  const { assignment } = session;
  if (!assignment.placedKubernetes) {
    throw new Error('Kubernetes placement is unavailable in a provider run.');
  }
  const signal = AbortSignal.any([session.cancellation.signal, member.cancel.signal]);
  const assertLease = () => {
    leaseLive(session, member);
    signal.throwIfAborted();
  };
  return placeControllerTrial({
    config,
    pool,
    scope: member.scope,
    root: member.root,
    contextId: request.harbor_trial_id,
    environment: {
      ...assignment.placedKubernetes(member.agent),
      resources: assignment.profile.main,
    },
    signal,
    assertLease,
    waitForPlacement: session.waitForPlacement,
    ...(compute ? { compute } : {}),
    work: member.work,
  }).catch((error: unknown) => deniedPlacement(member, error));
};

/** Apply a start grant, or stop the member whose lease ended while it was placing. */
const deliverGrant = (
  session: RuntimeSession,
  member: RuntimeMember,
  granted: RuntimeMember['granted'],
) => {
  if (!granted) {
    return;
  }
  member.granted = granted;
  if (!leaseLive(session, member)) {
    stopMember(session, member);
    return;
  }
  session.providerStarted?.();
};

const startReply = (session: RuntimeSession, member: RuntimeMember, request: StartRequest) => {
  const granted = member.granted;
  const recorded = granted !== undefined && !member.denied;
  if (session.provider) {
    return controllerProviderRuntimeReplySchema.parse({
      protocol: 'controller_provider_v1',
      request_id: request.request_id,
      ...(recorded ? { status: 'recorded' } : { status: 'denied', reason: 'unavailable' }),
    });
  }
  return controllerRuntimeReplySchema.parse({
    protocol: 'controller_kubernetes_v1',
    request_id: request.request_id,
    ...(recorded && 'placement' in granted
      ? { status: 'granted', placement: granted.placement }
      : { status: 'denied', reason: 'unavailable' }),
  });
};

const startMember = async (
  session: RuntimeSession,
  member: RuntimeMember,
  request: StartRequest,
) => {
  if (member.requested) {
    throw new Error('Unexpected duplicate runtime placement request.');
  }
  member.requested = true;
  member.harborTrialId = request.harbor_trial_id;
  assertOwnedHarborDirectory(session, member, request);
  const granted = leaseLive(session, member) ? await placeMember(session, member, request) : null;
  deliverGrant(session, member, granted ?? undefined);
  member.denied = !granted || member.cancel.signal.aborted;
  session.cancellation.signal.throwIfAborted();
  return startReply(session, member, request);
};

const handleRuntimeRequest = async (session: RuntimeSession, line: string) => {
  session.cancellation.signal.throwIfAborted();
  const raw = parseJson(line);
  const request =
    raw !== null &&
    typeof raw === 'object' &&
    'protocol' in raw &&
    raw['protocol'] === 'controller_provider_v1'
      ? controllerProviderRuntimeRequestSchema.parse(raw)
      : controllerRuntimeRequestSchema.parse(raw);
  const member = session.members.get(request.trial_id);
  if (!member || member.scope.attempt !== request.attempt) {
    throw new Error('Runtime request differs from its owned attempt.');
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
