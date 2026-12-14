import type { z } from 'zod';
import type {
  providerSandboxSettingsSchema,
  taskEnforcementSchema,
  EvalConfig,
  PlanAuth,
  PreparedEvalCandidate,
  TrialRecord,
} from '@malm/eval-contracts';
import type { nativeSecurityProfileSchema } from './schemas/harbor-evaluation-job.schema.ts';
import type { httpMcpForwarderSchema } from '../proxies/http-mcp-forwarder-route.schema.ts';
import type { TrialModelCredential } from '../assigned/assignment.schema.ts';

export type TaskEnforcement = z.infer<typeof taskEnforcementSchema>;
export type SecurityProfile = z.infer<typeof nativeSecurityProfileSchema>;
export type MccpRoute = z.infer<typeof httpMcpForwarderSchema>;

export type WriteJobInput = {
  /** Working directory for launchers, task instructions and generated configuration. */
  directory: string;
  workspaceDirectory: string;
  attempts: TrialRecord[];
  concurrency?: number;
  modelCredentials?: TrialModelCredential[];
  mcpForwardingUrl?: string;
  taskEnforcement?: z.infer<typeof taskEnforcementSchema>;
  securityProfile?: z.infer<typeof nativeSecurityProfileSchema>;
  /** A Harbor sandbox provider whose proxy holds the model key. */
  provider?: z.infer<typeof providerSandboxSettingsSchema>;
  /** The plan logins a local Docker trial uploads into its sandbox, one per plan its agents name. */
  planLogins?: { plan: PlanAuth; file: string }[];
  agentIndexes?: number[];
  /** Harbor writes its job/trial evidence here directly, including while trials are active. */
  evidenceDirectory: string;
  executionId: string;
  config: EvalConfig;
  candidate: PreparedEvalCandidate;
  taskDirectories: string[];
  repetitions?: number;
};
