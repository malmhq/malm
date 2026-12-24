import { ApiError } from '@malm/contracts';
import {
  hostedEvalConfigSchema,
  type EvalConfig,
  type ExecutionBuild,
  type inputManifestSchema,
} from '@malm/eval-contracts';
import { and, eq } from 'drizzle-orm';
import type { z } from 'zod';
import type { Transaction } from '../../database/connection.ts';
import { uploads } from '../database/tables/uploads.ts';

type InputFile = z.infer<typeof inputManifestSchema>['files'][number];

const refused = (message: string, hint: string) =>
  new ApiError({ status: 400, code: 'EXECUTION_BUILD_INVALID', message, hint });

const withAddress = (config: EvalConfig, url: string) => {
  if (config.interface.kind !== 'mcp-http') {
    throw refused(
      `An MCP address fits only a remote MCP server; this evaluation tests a ${config.interface.kind} interface.`,
      'Give a package version instead, or run an evaluation whose interface.kind is mcp-http.',
    );
  }
  return { ...config, interface: { ...config.interface, url } };
};

type PackageSource = Extract<EvalConfig['source'], { kind: 'npm' | 'pypi' | 'package' }>;

const packageLabel = { npm: 'a npm', pypi: 'a pypi', package: 'an uploaded' };

const withPackage = (config: EvalConfig, source: PackageSource) => {
  const { kind } = config.interface;
  const fits =
    kind === 'cli' ||
    kind === 'mcp-stdio' ||
    (kind === 'plugin' && source.kind === 'npm' && config.source?.kind === 'npm');
  if (!config.source || !fits) {
    throw refused(
      `This evaluation cannot take ${packageLabel[source.kind]} package: it must test a CLI, a stdio MCP server or an npm plugin that has a source.`,
      'Change the saved evaluation with malm eval setup, or give an MCP address for a remote server.',
    );
  }
  return { ...config, source };
};

const uploadedSource = (version: string, uploaded: InputFile | undefined): PackageSource => {
  if (!uploaded) {
    throw refused(
      'This upload is not a sealed build upload of this evaluation.',
      'Upload the package again with malm eval execute --package-file.',
    );
  }
  return { kind: 'package', path: uploaded.path, version };
};

const replaced = (config: EvalConfig, build: ExecutionBuild, uploaded: InputFile | undefined) => {
  if (build.kind === 'mcp-url') {
    return withAddress(config, build.url);
  }
  return withPackage(
    config,
    build.kind === 'upload' ? uploadedSource(build.version, uploaded) : build,
  );
};

/** The configuration a run freezes: the saved one with only the tested build replaced. */
export const applyExecutionBuild = (
  config: EvalConfig,
  build: ExecutionBuild | undefined,
  uploaded?: InputFile,
): EvalConfig => (build ? hostedEvalConfigSchema.parse(replaced(config, build, uploaded)) : config);

/** The sealed file of a build upload, only from this organization and this evaluation. */
export const readBuildUpload = async (
  client: Transaction,
  { orgId, evaluationId }: { orgId: string; evaluationId: string },
  build: ExecutionBuild | undefined,
): Promise<InputFile | undefined> => {
  if (build?.kind !== 'upload') {
    return undefined;
  }
  const [row] = await client
    .select({ state: uploads.state })
    .from(uploads)
    .where(
      and(
        eq(uploads.org_id, orgId),
        eq(uploads.id, build.upload_id),
        eq(uploads.evaluation_id, evaluationId),
      ),
    );
  const plan = row?.state;
  const file = plan?.build && plan.state === 'sealed' ? plan.files[0] : undefined;
  if (!file) {
    return undefined;
  }
  const prefix = `orgs/${orgId}/evaluations/${evaluationId}/inputs/${build.upload_id}`;
  return { ...file, key: `${prefix}/files/0-${file.sha256}` };
};
