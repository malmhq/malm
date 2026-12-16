import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { parseJson } from '@malm/contracts';
import type { z } from 'zod';
import { jsonValueSchema, enoentErrorSchema } from './read-cli-invocations.schema.ts';
import type { CliObservation } from '../observations.schema.ts';
import {
  resolveEvidencePath,
  readEvidenceJson,
  readArtifact,
} from '../utils/read-evidence-file.ts';
import { cliInvocationSchema } from './invocation.schema.ts';

type ArtifactRead = Awaited<ReturnType<typeof readArtifact>>;
type InvocationRecord = z.infer<typeof cliInvocationSchema>;

interface CliInvocationOptions {
  command: string | string[];
  active: boolean;
}

interface ScanContext {
  directory: string;
  path: string;
  commands: string[];
  active: boolean;
}

interface Streams {
  stdout: ArtifactRead;
  stderr: ArtifactRead;
}

const missingRecorderResult = (active: boolean) => ({
  calls: [],
  limitations: [
    'The completed task produced no CLI recorder invocation files, so zero wrapper invocations were observed.',
  ],
  coverage: active ? ('partial' as const) : ('complete' as const),
  missing: true,
});

const readRecorderNames = async (
  directory: string,
  path: string,
  active: boolean,
): Promise<string[] | ReturnType<typeof missingRecorderResult> | null> => {
  try {
    return await readdir(await resolveEvidencePath(directory, path));
  } catch (error) {
    return enoentErrorSchema.safeParse(error).success ? missingRecorderResult(active) : null;
  }
};

const hasOrphans = (names: string[]) =>
  names.some(
    (name) =>
      name.endsWith('.tmp') ||
      (/\.(stdout|stderr)$/u.test(name) &&
        !names.includes(name.replace(/\.(stdout|stderr)$/u, '.json'))),
  );

const parseOutput = (
  stdoutText: string | null,
  outputComplete: boolean,
): { output: CliObservation['output']; jsonValid: boolean | null } => {
  if (!outputComplete || typeof stdoutText !== 'string') {
    return { output: stdoutText, jsonValid: null };
  }
  try {
    return { output: jsonValueSchema.parse(parseJson(stdoutText)), jsonValid: true };
  } catch {
    return { output: stdoutText, jsonValid: false };
  }
};

const isOutputComplete = (value: InvocationRecord, stdout: ArtifactRead) =>
  value.pid !== null &&
  value.finished_at !== null &&
  value.error === null &&
  stdout.status === 'available';

const isIncomplete = (value: InvocationRecord, { stdout, stderr }: Streams) =>
  !isOutputComplete(value, stdout) || value.exit_code === null || stderr.status !== 'available';

const readStdoutText = (value: InvocationRecord, stdout: ArtifactRead) =>
  value.pid !== null && stdout.status === 'available' ? stdout.data.toString('utf8') : null;

const joinTextOutput = (stdoutText: string | null, stderr: ArtifactRead) =>
  stdoutText !== null && stderr.status === 'available'
    ? [stdoutText, stderr.data.toString('utf8')].join('\n')
    : null;

const unknownExitReason = (value: InvocationRecord) =>
  value.signal ? `Terminated by ${value.signal}.` : 'No process exit was retained.';

const execution = (value: InvocationRecord) =>
  value.pid !== null
    ? { status: 'known' as const }
    : { status: 'unknown' as const, reason: value.error ?? 'Launch failed.' };

const exitAttribution = (value: InvocationRecord) =>
  value.pid !== null && value.exit_code !== null
    ? { status: 'known' as const }
    : { status: 'unknown' as const, reason: unknownExitReason(value) };

const outputAttribution = (value: InvocationRecord, stdout: ArtifactRead) =>
  value.pid !== null && stdout.status === 'available'
    ? { status: 'known' as const }
    : {
        status: 'unknown' as const,
        reason: 'Recorded stdout or confirmed process start is unavailable.',
      };

const buildOrdering = (value: InvocationRecord, path: string, metadataPath: string) =>
  value.ordering
    ? {
        ordering: [
          {
            scope: path,
            basis: 'clock' as const,
            started: value.ordering.started,
            completed:
              value.finished_at !== null && value.pid !== null && value.error === null
                ? value.ordering.completed
                : null,
            evidence: [{ path: metadataPath }],
          },
        ],
      }
    : {};

const buildCall = (value: InvocationRecord, path: string, streams: Streams): CliObservation => {
  const { stdout, stderr } = streams;
  const metadataPath = join(path, `${value.id}.json`);
  const outputComplete = isOutputComplete(value, stdout);
  const stdoutText = readStdoutText(value, stdout);
  const { output, jsonValid } = parseOutput(stdoutText, outputComplete);
  return {
    id: value.id,
    source: 'recorder',
    shell_call_id: null,
    source_start: 0,
    source_end: 0,
    timestamp: value.started_at,
    ...buildOrdering(value, path, metadataPath),
    command: value.command,
    arguments: value.command.slice(1),
    execution: execution(value),
    exit_code: value.pid !== null ? value.exit_code : null,
    exit_attribution: exitAttribution(value),
    output,
    text_output: joinTextOutput(stdoutText, stderr),
    output_complete: outputComplete,
    json_valid: jsonValid,
    output_attribution: outputAttribution(value, stdout),
    evidence: [
      { path: metadataPath },
      { path: join(path, `${value.id}.stdout`) },
      { path: join(path, `${value.id}.stderr`) },
    ],
  };
};

/** One recorder file yields either an observation or a limitation; both mean incomplete coverage. */
const readInvocation = async (
  { directory, path, commands, active }: ScanContext,
  name: string,
): Promise<{ calls: CliObservation[]; limitations: string[] }> => {
  const record = await readEvidenceJson(directory, join(path, name), {
    schema: cliInvocationSchema,
    active: active,
  });
  if (
    record.status !== 'available' ||
    !commands.includes(record.data.command[0] ?? '') ||
    name !== `${record.data.id}.json`
  ) {
    return {
      calls: [],
      limitations: [`CLI invocation record ${name} is unavailable or invalid.`],
    };
  }
  const value = record.data;
  const streams = {
    stdout: await readArtifact(directory, join(path, `${value.id}.stdout`), active),
    stderr: await readArtifact(directory, join(path, `${value.id}.stderr`), active),
  };
  return {
    calls: [buildCall(value, path, streams)],
    limitations: isIncomplete(value, streams)
      ? [`Invocation ${value.id} has incomplete output or execution evidence.`]
      : [],
  };
};

/** Records replace shell-derived calls as a set; merging both would double-count invocations. */
export const readCliInvocations = async (
  directory: string,
  path: string,
  { command, active }: CliInvocationOptions,
) => {
  const names = await readRecorderNames(directory, path, active);
  if (!Array.isArray(names)) {
    return names;
  }
  const context: ScanContext = { directory, path, commands: [command].flat(), active };
  const calls: CliObservation[] = [];
  // Completeness describes the retained recorder set, not processes that bypassed the wrapper.
  let complete = !active;
  const limitations = [
    'Coverage and verdicts apply to retained CLI recorder invocations. Direct execution of the underlying binary and entirely missing records cannot be detected by this recorder.',
  ];
  if (hasOrphans(names)) {
    complete = false;
    limitations.push('CLI recording contains unfinished or orphaned invocation files.');
  }
  for (const name of names.filter((name) => name.endsWith('.json')).sort()) {
    const result = await readInvocation(context, name);
    complete = complete && !result.limitations.length;
    limitations.push(...result.limitations);
    calls.push(...result.calls);
  }
  calls.sort(
    (a, b) => (a.timestamp ?? '').localeCompare(b.timestamp ?? '') || a.id.localeCompare(b.id),
  );
  return {
    calls,
    limitations,
    coverage: complete ? ('complete' as const) : ('partial' as const),
    missing: false,
  };
};
