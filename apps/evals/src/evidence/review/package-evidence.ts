import { EvaluationError } from '../../execution/errors.ts';
import { evidenceErrors } from '../errors.ts';
import { createHash } from 'node:crypto';
import { v4 as randomUUID } from 'uuid';
import type { Stats } from 'node:fs';
import { lstat, mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { basename, extname, join, relative, resolve } from 'node:path';
import { reviewEvidenceManifestSchema, type ReviewEvidenceSource } from '@malm/eval-contracts';
import { resolveEvidencePath } from '../utils/read-evidence-file.ts';
import { harborEvidenceLayout } from '../harbor/evidence-layout.ts';
import { createDiagnosticRedactor } from '../utils/diagnostic-redactor.ts';
import { artifactCaptureGaps } from './artifact-capture.ts';
import type { ReviewEvidenceInput } from './review-evidence.schema.ts';
import {
  exceedsBudget,
  maximumSources,
  rawRefusal,
  sanitizeBody,
  sanitizedRefusal,
  type Packaging,
  type Sanitized,
} from './sanitize-evidence.ts';
import { loadPackagingTarget, snapshotLimitations } from './packaging-target.ts';
import type { Handoff, Scenario, Trial } from './packaging-target.ts';

export const evidenceDigest = (value: string | Buffer): string =>
  createHash('sha256').update(value).digest('hex');

export const credentialFile =
  /^(?:auth|credentials|secrets)\.json$|^\.env(?:\.|$)|\.(?:pem|key|p12)$/iu;
const binaryNative = /\.(?:db|sqlite|sqlite3)(?:-wal|-shm)?$/iu;

type Role = ReviewEvidenceSource['role'];
type Subject = { path: string; role: Role; original?: ReviewEvidenceSource['original'] };

const unavailable = (packaging: Packaging, subject: Subject, reason: string): void => {
  packaging.sources.push({
    source_id: `source-${String(packaging.sources.length)}`,
    original: { path: packaging.redact(subject.path) },
    role: subject.role,
    status: 'unavailable',
    reason,
  });
};

const store = async (
  packaging: Packaging,
  subject: Subject,
  copy: { data: Buffer; sanitized: Sanitized },
): Promise<void> => {
  const { data, sanitized } = copy;
  const { body } = sanitized;
  const original = subject.original ?? { path: subject.path };
  const extension = sanitized.format === 'binary' ? '.bin' : extname(subject.path) || '.txt';
  const sourceId =
    subject.role === 'task'
      ? 'task.json'
      : `source-${String(packaging.sources.length)}${extension}`;
  const destination = subject.role === 'task' ? sourceId : join('sources', sourceId);
  await writeFile(join(packaging.temporary, destination), body, { mode: 0o600, flag: 'wx' });
  packaging.totalBytes += body.length;
  packaging.sources.push({
    source_id: sourceId,
    original: { ...original, path: packaging.redact(original.path) },
    role: subject.role,
    status: 'available',
    path: destination,
    format: sanitized.format,
    bytes: body.length,
    sha256: evidenceDigest(body),
    original_sha256: evidenceDigest(data),
    redacted: sanitized.redacted,
  });
};

const save = async (packaging: Packaging, subject: Subject, data: Buffer): Promise<void> => {
  const decoded = data.toString('utf8');
  const binary = decoded.includes('\0') || !Buffer.from(decoded).equals(data);
  const early = rawRefusal(packaging, data, binary);
  if (early) {
    unavailable(packaging, subject, early);
    return;
  }
  const sanitized = sanitizeBody(packaging, subject.path, { data, binary });
  const late = sanitizedRefusal(packaging, sanitized);
  if (late) {
    unavailable(packaging, subject, late);
    return;
  }
  await store(packaging, subject, { data, sanitized });
};

/** Resolve a retained path; records the source as unavailable and returns undefined when unsafe. */
const inspectSource = async (packaging: Packaging, subject: Subject) => {
  const { path } = subject;
  try {
    const target = await resolveEvidencePath(packaging.root, path);
    const metadata = await lstat(join(packaging.root, path));
    if (metadata.isSymbolicLink() || target !== resolve(packaging.root, path)) {
      unavailable(packaging, subject, 'Symbolic-link evidence is not copied.');
      return undefined;
    }
    return { target, metadata };
  } catch {
    unavailable(
      packaging,
      subject,
      'The retained source is missing, inaccessible or outside this execution.',
    );
    return undefined;
  }
};

const visitDirectory = async (
  packaging: Packaging,
  subject: Subject,
  target: string,
): Promise<void> => {
  const children = await readdir(target);
  if (!children.length) {
    unavailable(packaging, subject, 'The retained directory is empty.');
  }
  for (const child of children.sort()) {
    await visit(
      packaging,
      join(subject.path, child),
      subject.role === 'native' && child === 'cli-invocations' ? 'recorder' : subject.role,
    );
  }
};

const visitFile = async (packaging: Packaging, subject: Subject, target: string): Promise<void> => {
  const body = await readFile(target).catch(() => null);
  if (body === null) {
    unavailable(packaging, subject, 'The retained source could not be read.');
    return;
  }
  await save(packaging, subject, body);
};

const visitInspected = async (
  packaging: Packaging,
  subject: Subject,
  inspected: { target: string; metadata: Stats },
): Promise<void> => {
  const { path, role } = subject;
  const { target, metadata } = inspected;
  if (credentialFile.test(basename(path)) || (role === 'native' && binaryNative.test(path))) {
    unavailable(
      packaging,
      subject,
      'Credential file or unsupported credential-bearing native database excluded.',
    );
  } else if (metadata.isDirectory()) {
    await visitDirectory(packaging, subject, target);
  } else if (!metadata.isFile()) {
    unavailable(packaging, subject, 'Unsupported evidence file type.');
  } else if (exceedsBudget(packaging, metadata.size)) {
    unavailable(
      packaging,
      subject,
      'Evidence storage budget exceeded; the body was not truncated or copied.',
    );
  } else {
    await visitFile(packaging, subject, target);
  }
};

const visit = async (packaging: Packaging, path: string, role: Role): Promise<void> => {
  if (packaging.visited.has(path)) {
    return;
  }
  packaging.visited.add(path);
  if (packaging.sources.length >= maximumSources) {
    throw new EvaluationError(evidenceErrors.evidenceSourceCountExceeded());
  }
  const subject = { path, role };
  const inspected = await inspectSource(packaging, subject);
  if (inspected) {
    await visitInspected(packaging, subject, inspected);
  }
};

const visitHarborEvidence = async (
  packaging: Packaging,
  input: ReviewEvidenceInput,
  harbored: { trial: Trial & { harbor_directory: string }; handoff: Handoff },
): Promise<void> => {
  const harbor = relative(input.runDirectory, harbored.trial.harbor_directory);
  if (harbored.handoff) {
    await visit(packaging, harbored.handoff.path, 'collection');
  }
  await visit(packaging, join(harbor, harborEvidenceLayout.taskTrajectory), 'trajectory');
  const artifactManifest = join(harbor, harborEvidenceLayout.taskArtifacts);
  await visit(packaging, artifactManifest, 'collection');
  const collectionSource = packaging.sources.find(
    (source) => source.original.path === packaging.redact(artifactManifest),
  );
  if (collectionSource?.status === 'available') {
    packaging.limitations.push(
      ...(await artifactCaptureGaps(
        join(packaging.temporary, collectionSource.path),
        packaging.redact,
      )),
    );
  }
  await visit(packaging, join(harbor, harborEvidenceLayout.taskAgentDirectory), 'native');
  await visit(packaging, join(harbor, 'steps/task/artifacts'), 'artifact');
};

const visitTrialEvidence = async (
  packaging: Packaging,
  input: ReviewEvidenceInput,
  target: { trial: Trial; handoff: Handoff; scenario: Scenario },
): Promise<void> => {
  const { trial, handoff, scenario } = target;
  if (trial.harbor_directory) {
    await visitHarborEvidence(packaging, input, {
      trial: { ...trial, harbor_directory: trial.harbor_directory },
      handoff,
    });
  } else {
    unavailable(
      packaging,
      { path: 'harbor/task', role: 'trajectory' },
      'No runtime evidence directory was retained.',
    );
  }
  if (scenario.preparation) {
    await visit(packaging, join('evidence/preparation', scenario.id), 'preparation');
  }
};

const publishSnapshot = async (
  packaging: Packaging,
  input: ReviewEvidenceInput,
  identity: { executionId: string; trialId: string },
) => {
  const manifest = reviewEvidenceManifestSchema.parse({
    version: 2,
    execution_id: identity.executionId,
    trial_id: identity.trialId,
    sources: packaging.sources,
    limitations: packaging.limitations,
  });
  const serialized = `${JSON.stringify(manifest, null, 2)}\n`;
  await writeFile(join(packaging.temporary, 'manifest.json'), serialized, { mode: 0o600 });
  await writeFile(
    join(packaging.temporary, 'timeline.jsonl'),
    packaging.sources.map((source) => JSON.stringify(source)).join('\n') + '\n',
    { mode: 0o600 },
  );
  await rename(packaging.temporary, input.snapshotDirectory);
  return { manifest, sha256: evidenceDigest(serialized), directory: input.snapshotDirectory };
};

/** Freeze task-only saved sources; unavailable exports remain explicit rather than reconstructed. */
export const packageReviewEvidence = async (input: ReviewEvidenceInput) => {
  const { execution, trial, handoff, scenario } = await loadPackagingTarget(input);
  const temporary = `${input.snapshotDirectory}.${randomUUID()}.pending`;
  await mkdir(join(temporary, 'sources'), { recursive: true, mode: 0o700 });
  const packaging: Packaging = {
    secrets: input.secrets,
    root: await resolveEvidencePath(input.runDirectory, '.'),
    temporary,
    sources: [],
    limitations: snapshotLimitations(handoff),
    visited: new Set<string>(),
    totalBytes: 0,
    redact: createDiagnosticRedactor(input.secrets, 'evidence'),
    redactValue: createDiagnosticRedactor(input.secrets, 'structured'),
  };
  try {
    await save(
      packaging,
      {
        path: 'task.json',
        role: 'task',
        original: {
          path: 'execution.json',
          pointer: `/config/scenarios/${String(execution.config.scenarios.indexOf(scenario))}`,
        },
      },
      Buffer.from(JSON.stringify(scenario, null, 2)),
    );
    if (packaging.sources[0]?.status !== 'available') {
      throw new EvaluationError(evidenceErrors.originalTaskBudgetExceeded());
    }
    await visitTrialEvidence(packaging, input, { trial, handoff, scenario });
    return await publishSnapshot(packaging, input, {
      executionId: execution.execution_id,
      trialId: trial.trial_id,
    });
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
};
