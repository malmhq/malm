import { CliError } from '../../../errors.ts';
import { ApiHttpError } from '../../client.ts';
import { unknownBuildFieldSchema } from './submission.schema.ts';

const lacksBuildField = (error: ApiHttpError) =>
  unknownBuildFieldSchema
    .safeParse(error.response?.details)
    .data?.fields.some((field) => field.keys?.includes('build')) ?? false;

/** A server without run builds refuses the unknown field; it never runs the saved build instead. */
export const refusedBuild = (error: unknown, { build }: { build?: unknown }) =>
  build && error instanceof ApiHttpError && lacksBuildField(error)
    ? new CliError({
        code: 'SERVER_TOO_OLD',
        message: 'The server is too old to take a build at run time. No execution was submitted.',
        hint: 'Upgrade the server, or run without --package, --package-file and --mcp-url.',
      })
    : undefined;
