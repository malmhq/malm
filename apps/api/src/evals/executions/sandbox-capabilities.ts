import {
  ApiError,
  sandboxFindings,
  type SandboxCapabilityFinding,
  type SandboxWarning,
} from '@malm/contracts';
import { sandboxRequirementsFor, type EvalConfig } from '@malm/eval-contracts';
import type { Transaction } from '../../database/connection.ts';
import { readSandboxSelection } from '../../sandboxes/service.ts';

type SandboxRefusal = Extract<SandboxCapabilityFinding, { level: 'refuse' }>;
type SandboxWarningFinding = Extract<SandboxCapabilityFinding, { level: 'warn' }>;

/** What the selected sandbox can and cannot do for one saved eval. */
export type SandboxCapabilityReport = {
  provider: string;
  refusals: SandboxRefusal[];
  warnings: SandboxWarning[];
};

const isRefusal = (finding: SandboxCapabilityFinding): finding is SandboxRefusal =>
  finding.level === 'refuse';

const isWarning = (finding: SandboxCapabilityFinding): finding is SandboxWarningFinding =>
  finding.level === 'warn';

const warningOf = (finding: SandboxWarningFinding): SandboxWarning => ({
  code: finding.code,
  message: finding.message,
  hint: finding.hint,
});

/**
 * The org's sandbox choice checked against what one eval needs. Preview and
 * submission call it. The controller's attempt path must call it again before it
 * launches, because the organization can change its sandbox after submission.
 */
export const sandboxCapabilityReport = async (
  client: Transaction,
  orgId: string,
  config: Pick<EvalConfig, 'settings'>,
): Promise<SandboxCapabilityReport> => {
  const { provider } = await readSandboxSelection(client, orgId);
  const findings = sandboxFindings(provider, sandboxRequirementsFor(config));
  return {
    provider,
    refusals: findings.filter(isRefusal),
    warnings: findings.filter(isWarning).map(warningOf),
  };
};

/** Refuse submission with the first capability the selected sandbox cannot meet. */
export const requireSandboxCapabilities = async (
  client: Transaction,
  orgId: string,
  config: Pick<EvalConfig, 'settings'>,
): Promise<SandboxCapabilityReport> => {
  const report = await sandboxCapabilityReport(client, orgId, config);
  const [refusal] = report.refusals;
  if (refusal !== undefined) {
    throw new ApiError(409, refusal.code, refusal.message, { hint: refusal.hint });
  }
  return report;
};
