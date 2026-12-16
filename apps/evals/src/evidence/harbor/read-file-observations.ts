import { createHash } from 'node:crypto';
import { stat } from 'node:fs/promises';
import { posix } from 'node:path';
import type { z } from 'zod';
import type { EvalRequirement } from '@malm/eval-contracts';
import type { FileObservation } from '../observations.schema.ts';
import {
  readArtifact,
  readEvidenceJson,
  resolveEvidencePath,
  type EvidenceSource,
} from '../utils/read-evidence-file.ts';
import {
  harborArtifactManifestSchema,
  harborSkippedEntriesSchema,
} from './schemas/artifact-manifest.schema.ts';
import { harborArtifactPath } from './read-harbor-evidence.ts';

/**
 * The file is missing from a host directory copy that exists; pending or unreadable reads are not
 * absence, and neither is a path at or under an entry the download skipped (a symlink may lead to it).
 */
const absentFromCopy = async (
  directory: string,
  artifact: EvidenceSource<Buffer>,
  copy: string,
): Promise<boolean> => {
  if (artifact.status !== 'unavailable' || artifact.reason !== 'missing') {
    return false;
  }
  const suffix = posix.relative(copy, artifact.path);
  const skipped = await readEvidenceJson(directory, `${copy}.skipped.json`, {
    schema: harborSkippedEntriesSchema,
    active: false,
  });
  const hidden =
    skipped.status === 'available'
      ? skipped.data.some((entry) => suffix === entry || suffix.startsWith(`${entry}/`))
      : skipped.status !== 'unavailable' || skipped.reason !== 'missing';
  return (
    !hidden &&
    (await resolveEvidencePath(directory, copy)
      .then(stat)
      .then(
        (metadata) => metadata.isDirectory(),
        () => false,
      ))
  );
};

type ManifestEntries = z.infer<typeof harborArtifactManifestSchema>;
type ManifestEntry = ManifestEntries[number];

interface ReadContext {
  directory: string;
  manifestPath: string;
  workingDirectory: string;
  active: boolean;
}

interface Candidate {
  entry: ManifestEntry;
  index: number;
  suffix: string;
}

// An empty suffix means the entry's source is the requested path itself.
const isUnder = (entry: ManifestEntry, suffix: string) =>
  suffix === '' ||
  (entry.type === 'directory' &&
    suffix !== '..' &&
    !suffix.startsWith('../') &&
    !posix.isAbsolute(suffix));

/** The path of the requested file below a collected entry, or null when the entry cannot hold it. */
const collectedSuffix = (entry: ManifestEntry, workingDirectory: string, requested: string) => {
  if (entry.service && entry.service !== 'main') {
    return null;
  }
  const source = posix.resolve(workingDirectory, entry.source);
  const suffix = posix.relative(source, requested);
  if (!isUnder(entry, suffix) || entry.status !== 'ok' || !entry.destination) {
    return null;
  }
  return suffix;
};

/** Present (`exists: true`), proven absent (`exists: false`), or null when the copy proves nothing. */
const observeCandidate = async (
  context: ReadContext,
  file: FileObservation,
  { entry, index, suffix }: Candidate,
): Promise<FileObservation | null> => {
  const { directory, manifestPath, active } = context;
  const destination = entry.destination ?? '';
  const path = harborArtifactPath(manifestPath, posix.join(destination, suffix));
  const artifact = await readArtifact(directory, path, active);
  const pointer = { path: manifestPath, pointer: `/${String(index)}` };
  if (artifact.status === 'available') {
    return {
      ...file,
      exists: true,
      bytes: artifact.data.length,
      sha256: createHash('sha256').update(artifact.data).digest('hex'),
      limitation: null,
      evidence: [pointer, { path }],
    };
  }
  const copy = harborArtifactPath(manifestPath, destination);
  if (!(await absentFromCopy(directory, artifact, copy))) {
    return null;
  }
  return { ...file, exists: false, limitation: null, evidence: [pointer, { path: copy }] };
};

const observeRequested = async (
  context: ReadContext,
  file: FileObservation,
  entries: ManifestEntries,
): Promise<FileObservation> => {
  const { workingDirectory } = context;
  const requested = posix.resolve(workingDirectory, file.path);
  let absent: FileObservation | null = null;
  for (const [index, entry] of entries.entries()) {
    const suffix = collectedSuffix(entry, workingDirectory, requested);
    if (suffix === null) {
      continue;
    }
    const observed = await observeCandidate(context, file, { entry, index, suffix });
    if (observed?.exists) {
      return observed;
    }
    absent = observed ?? absent;
  }
  return absent ?? file;
};

/**
 * A missing host artifact proves absence only inside a directory Harbor reports
 * as collected: its download tars the whole directory and fails on any partial
 * copy, so an `ok` entry holds every regular file, and the symlinks and special
 * files it skipped are listed beside the copy. Anything else stays unknown.
 */
export const readFileObservations = async (
  directory: string,
  manifestPath: string,
  options: { requirements: EvalRequirement[]; workingDirectory: string; active: boolean },
): Promise<FileObservation[]> => {
  const { requirements, workingDirectory, active } = options;
  const manifest = await readEvidenceJson(directory, manifestPath, {
    schema: harborArtifactManifestSchema,
    active: active,
  });
  const context: ReadContext = { directory, manifestPath, workingDirectory, active };
  return Promise.all(
    requirements
      .filter((requirement) => requirement.kind === 'file')
      .map(async (requirement) => {
        const file: FileObservation = {
          path: requirement.path,
          exists: null,
          bytes: null,
          sha256: null,
          evidence: [{ path: manifestPath }],
          limitation:
            'The requested file was not verifiably collected. Its existence in the container is unknown.',
        };
        if (manifest.status !== 'available') {
          return file;
        }
        return observeRequested(context, file, manifest.data);
      }),
  );
};
