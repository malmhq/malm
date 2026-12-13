import { z } from 'zod';
import { sha256Schema } from '../platform/inputs.schema.ts';

import {
  evalSourceSchema,
  mcpHttpInterfaceSchema,
  pluginFormatSchema,
} from '../config/eval-config.schema.ts';
import { executableName } from '../config/eval-source.schema.ts';

// Preparation output retained by the run and shared by its trials.

const text = z.string().min(1);
const identitySchema = z
  .object({
    name: text,
    version: text.optional(),
    sha256: sha256Schema
      .describe('Checksum of the retained candidate artifact, when available.')
      .optional(),
    commit: text.describe('Resolved Git commit, when applicable.').optional(),
    source: evalSourceSchema
      .describe('Where a plugin was loaded from; `sha256` is the digest of what loaded.')
      .optional(),
  })
  .strict();

const cliInspectionSchema = z.object({ kind: z.literal('cli'), command: text }).strict();
export const mcpToolListSchema = z
  .object({
    tools: z.array(z.object({ name: text, description: z.string().optional() }).strict()),
  })
  .strict();
export const preparedMcpInspectionSchema = mcpToolListSchema
  .extend({
    kind: z.literal('mcp'),
    discovery: z.enum(['completed', 'deferred']).optional(),
    discovery_reason: z
      .enum(['pod-credential-boundary', 'install-at-start'])
      .describe(
        'Why discovery waits for the trial: a preparation credential boundary, or the interface installs inside the sandbox.',
      )
      .optional(),
  })
  .strict();

export const preparedEvalRuntimeSchema = z
  .object({
    kind: z.literal('docker'),
    image: text.describe(
      'Runtime image every sandbox starts from, containing the agents, toolchains and the CLI recorder. The same image serves every evaluation.',
    ),
    image_id: z
      .string()
      .regex(/^sha256:[a-f0-9]{64}$/u)
      .describe(
        'Immutable identity of the runtime image; execution verifies the reference resolves to it.',
      ),
    platform: z.enum(['linux/amd64', 'linux/arm64']),
    runtime_digest: z
      .string()
      .regex(/^sha256:[a-f0-9]{64}$/u)
      .optional()
      .describe('Digest of the published runtime image recorded for this run.'),
    agent_installations: z
      .array(text)
      .min(1)
      .describe('Agent names and versions the runtime image carries.'),
    cli_recorder: z
      .object({
        protocol: z.literal('cli_recorder_v1'),
        commands: z
          .array(executableName)
          .min(1)
          .refine((commands) => new Set(commands).size === commands.length),
        script_sha256: sha256Schema,
        base_image_id: z
          .string()
          .regex(/^sha256:[a-f0-9]{64}$/u)
          .optional()
          .describe(
            'The candidate image the isolated builder wrapped; absent when trials wrap the command themselves.',
          ),
      })
      .strict()
      .optional(),
    working_directory: z
      .string()
      .regex(/^\//u)
      .describe('Absolute directory inside the sandbox from which the candidate is launched.'),
  })
  .strict()
  .describe(
    'Runtime environment shared by every trial. The image carries the agents and toolchains; a trial installs its candidate from the install plan before the agent starts.',
  );

const preparedInstallSchema = z
  .object({
    script: z
      .string()
      .min(1)
      .max(256 * 1024)
      .describe(
        'Shell script every trial runs as root before the agent starts: the source install, then eval.json setup, then the CLI recorder wrap.',
      ),
    sha256: sha256Schema.describe('Hash of the install script, recorded with the run.'),
    checked: z
      .boolean()
      .describe(
        'Whether setup ran this exact script once in a real sandbox before the run. Pod-mode preparation records false without running it.',
      ),
    commands: z
      .array(executableName)
      .describe('Commands the recorder wraps after all setup finishes.'),
    uploads: z
      .array(
        z
          .object({
            source: text.describe(
              'Host file or folder copied into the sandbox before the script runs.',
            ),
            target: z.string().regex(/^\//u).describe('Absolute destination inside the sandbox.'),
          })
          .strict(),
      )
      .max(16),
  })
  .strict();

const localRuntimeFields = {
  source: evalSourceSchema
    .optional()
    .describe('Source and build settings used for this preparation; no resolved credentials.'),
  runtime: preparedEvalRuntimeSchema,
  install: preparedInstallSchema
    .optional()
    .describe('What every trial runs before its agent starts; absent when nothing is installed.'),
  command: text.describe(
    'Executable available in the prepared sandbox; never a shell command line.',
  ),
  args: z.array(z.string()).describe('Launch arguments. Must not contain resolved secrets.'),
};

const httpServerSchema = mcpHttpInterfaceSchema;
const preparedCliCandidateSchema = z
  .object({
    kind: z.literal('cli'),
    identity: identitySchema,
    inspection: cliInspectionSchema,
    ...localRuntimeFields,
  })
  .strict();
const preparedMcpStdioCandidateSchema = z
  .object({
    kind: z.literal('mcp-stdio'),
    identity: identitySchema,
    inspection: preparedMcpInspectionSchema,
    name: text.describe('MCP server name used by the agent.'),
    ...localRuntimeFields,
  })
  .strict();
const preparedMcpHttpCandidateSchema = z
  .object({
    kind: z.literal('mcp-http'),
    runtime: preparedEvalRuntimeSchema,
    install: preparedInstallSchema
      .optional()
      .describe('Setup commands a remote server evaluation still runs before the agent starts.'),
    identity: identitySchema,
    inspection: preparedMcpInspectionSchema,
    name: httpServerSchema.shape.server_name,
    url: httpServerSchema.shape.url,
    auth: httpServerSchema.shape.auth,
  })
  .strict();
export const pluginInspectionSchema = z
  .object({
    kind: z.literal('plugin'),
    skills: z.array(text),
    mcp_servers: z.array(text),
    extensions: z.array(text),
  })
  .strict();
const preparedPluginCandidateSchema = z
  .object({
    kind: z.literal('plugin'),
    identity: identitySchema,
    source: evalSourceSchema,
    runtime: preparedEvalRuntimeSchema,
    install: preparedInstallSchema
      .optional()
      .describe('What every trial runs before its agent starts so the plugin loads.'),
    format: pluginFormatSchema,
    root: text,
    entry: text.optional(),
    inspection: pluginInspectionSchema,
  })
  .strict();

export const preparedEvalCandidateSchema = z.discriminatedUnion('kind', [
  preparedCliCandidateSchema,
  preparedMcpStdioCandidateSchema,
  preparedMcpHttpCandidateSchema,
  preparedPluginCandidateSchema,
]);

export type PreparedEvalCandidate = z.infer<typeof preparedEvalCandidateSchema>;
export type PreparedEvalRuntime = z.infer<typeof preparedEvalRuntimeSchema>;
export type PreparedInstall = z.infer<typeof preparedInstallSchema>;
