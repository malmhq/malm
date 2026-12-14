import type { z } from 'zod';
import { canonicalJson, toJsonValue, type JsonValue } from '@malm/contracts';
import {
  providerControlRequestSchema,
  providerProofSchema,
  sandboxIntentLabel as intentLabel,
  sandboxSchema,
  sha256Schema,
  type ProviderControlRequest,
  type Sandbox,
  type SandboxIntent,
  type SandboxProof,
} from '@malm/eval-contracts';
import { ControllerOperationError } from '../diagnostics.ts';

export const invalid = (cause?: unknown) =>
  new ControllerOperationError(
    'SANDBOX_RECORD_INVALID',
    'A stored provider sandbox record is invalid. Retain the sandbox and its evidence, then inspect the record before releasing anything.',
    { cause },
  );

const record = <T>(schema: z.ZodType<T>, value: unknown): T => {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    throw invalid(parsed.error);
  }
  return parsed.data;
};

/** A stored object's fields, refusing one that would shadow a field the record holds itself. */
export const fields = (value: JsonValue, owned: string[]) => {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    owned.some((key) => key in value)
  ) {
    throw invalid();
  }
  return value;
};

const providerIntentSpecSchema = providerControlRequestSchema
  .pick({ provider: true, key_file: true, sandbox_timeout_sec: true })
  .extend({ artifact_sha256: sha256Schema })
  .strip();

/** The provider name and its private settings from a stored intent. */
export const providerSpecOf = (intent: SandboxIntent) =>
  record(providerIntentSpecSchema, fields(intent.spec, []));

export const providerSandboxOf = (sandbox: Sandbox) =>
  record(sandboxSchema.pick({ kind: true, id: true, labels: true }).strip(), sandbox);

export const proofOf = (proof: SandboxProof, provider: string) => {
  const detail = fields(proof.detail, ['observed_at']);
  return record(providerProofSchema, {
    ...detail,
    ...(detail['provider'] === undefined ? { provider } : {}),
    observed_at: proof.observed_at,
  });
};

/** The sandbox name the provider is asked to create, stable for recovery by label. */
export const providerSandboxName = (scope: {
  execution_id: string;
  trial_id: string;
  attempt: number;
}) => 'malm-' + canonicalJson(toJsonValue(scope)).hash.slice(0, 32);

export const providerIntentRecord = ({
  operation,
  artifactSha256,
  createdAt,
}: {
  operation: ProviderControlRequest;
  artifactSha256: string;
  createdAt: string;
}): SandboxIntent => ({
  kind: operation.provider,
  name: providerSandboxName(operation.scope),
  labels: { ...operation.labels, [intentLabel]: operation.intent_id },
  created_at: createdAt,
  spec: toJsonValue({
    provider: operation.provider,
    artifact_sha256: artifactSha256,
    sandbox_timeout_sec: operation.sandbox_timeout_sec,
    ...(operation.key_file ? { key_file: operation.key_file } : {}),
  }),
});

export const providerSandboxRecord = (report: {
  kind: string;
  id: string;
  labels: Record<string, string>;
}): Sandbox => ({
  kind: report.kind,
  id: report.id,
  labels: report.labels,
  detail: toJsonValue({ provider: report.kind }),
});

/** The provider's extra metadata is not part of Malm's record; keep only Malm's labels. */
const malmLabels = (operation: ProviderControlRequest) => ({
  ...operation.labels,
  [intentLabel]: operation.intent_id,
});

export const foundSandbox = (
  operation: ProviderControlRequest,
  found: { sandbox_id: string; labels: Record<string, string> },
) => {
  const expected = malmLabels(operation);
  const labels = Object.fromEntries(
    Object.entries(found.labels).filter(([name]) => name in expected),
  );
  return providerSandboxRecord({
    kind: operation.provider,
    id: found.sandbox_id,
    labels,
  });
};

export const proofOfState = (
  value: Parameters<typeof providerProofSchema.parse>[0],
): SandboxProof => {
  const { observed_at, ...detail } = providerProofSchema.parse(value);
  return { kind: detail.provider, observed_at, detail: toJsonValue(detail) };
};
