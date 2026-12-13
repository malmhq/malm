import { canonicalJson, toJsonValue } from '@malm/contracts';
import type { LinearObservationReceipt, Sandbox, SandboxProof } from '@malm/eval-contracts';
import type { LinearObservationReleaseBinding } from './observation.ts';

/** The committed release fields the final read binds to; a superset is accepted. */
export type ControllerTrialRelease = {
  capture: {
    release_receipt_pending?: boolean | undefined;
    manifest: {
      release_hash: string;
      config_sha256: string;
      input_sha256: string;
    } | null;
    sha256: string | null;
  };
  proof: SandboxProof;
  sandbox: Sandbox;
  acknowledgementSha256: string;
  status: string;
};

const manifestDiffersFromBaseline = (
  manifest: NonNullable<ControllerTrialRelease['capture']['manifest']>,
  sealed: LinearObservationReceipt,
) =>
  manifest.release_hash !== sealed.artifact_sha256 ||
  manifest.config_sha256 !== sealed.config_sha256 ||
  manifest.input_sha256 !== sealed.source_sha256;

/** The committed release proof the final read binds to, or undefined on a mismatch. */
export const releaseBinding = (
  released: ControllerTrialRelease,
  sealed: LinearObservationReceipt,
): LinearObservationReleaseBinding | undefined => {
  const { capture, proof } = released;
  const manifest = capture.manifest;
  if (
    !manifest ||
    !capture.sha256 ||
    released.acknowledgementSha256 !== capture.sha256 ||
    manifestDiffersFromBaseline(manifest, sealed)
  ) {
    return undefined;
  }
  return {
    capture_sha256: capture.sha256,
    sandbox_sha256: canonicalJson(toJsonValue(released.sandbox)).hash,
    release_acknowledgement_sha256: released.acknowledgementSha256,
    released_at: proof.observed_at,
  };
};
