import { sameJson } from '@malm/contracts';
import {
  providerControlRequestSchema,
  sandboxIntentLabel as intentLabel,
  type ProviderControlRequest,
  type Sandbox,
  type SandboxIntent,
  type SandboxProof,
} from '@malm/eval-contracts';
import {
  proofOf,
  providerSandboxName,
  providerSandboxOf,
  providerSpecOf,
} from './provider-record.ts';

/** The intent is the one the adapter's `plan` makes for this operation. */
export const plannedFor = (intent: SandboxIntent, operation: ProviderControlRequest) => {
  const request = providerControlRequestSchema.parse(operation);
  const spec = providerSpecOf(intent);
  return (
    intent.kind === request.provider &&
    intent.name === providerSandboxName(request.scope) &&
    spec.provider === request.provider &&
    spec.sandbox_timeout_sec === request.sandbox_timeout_sec &&
    intent.labels[intentLabel] === request.intent_id
  );
};

/** The sealed controller release the sandbox was planned with. */
export const intentArtifact = (intent: SandboxIntent) => providerSpecOf(intent).artifact_sha256;

/** `observed` is `recorded` with at most new facts added. */
export const refines = (recorded: Sandbox, observed: Sandbox) =>
  recorded.kind === observed.kind &&
  recorded.id === observed.id &&
  sameJson(recorded.labels, observed.labels);

/** The sandbox is the one the intent names. */
export const names = (intent: SandboxIntent, sandbox: Sandbox) =>
  intent.kind === sandbox.kind &&
  intent.labels[intentLabel] !== undefined &&
  intent.labels[intentLabel] === sandbox.labels[intentLabel];

/** The proof records a release through Harbor that the provider could not confirm. */
export const releaseUnconfirmed = (proof: SandboxProof) =>
  proofOf(proof, proof.kind).state === 'released_unverified';

/**
 * The proof shows this sandbox's workspace deleted, after the given acknowledgement or, with
 * `null`, without one. A `null` sandbox is a release of whatever carried the operation's labels.
 */
export const releaseProves = (
  proof: SandboxProof,
  sandbox: Sandbox | null,
  acknowledgementSha256: string | null,
) => {
  const known = sandbox ? providerSandboxOf(sandbox) : null;
  const parsed = proofOf(proof, known?.kind ?? proof.kind);
  return (
    parsed.sandbox_id === (known?.id ?? null) &&
    (acknowledgementSha256 === null
      ? parsed.acknowledgement_sha256 === undefined
      : parsed.acknowledgement_sha256 === acknowledgementSha256)
  );
};
