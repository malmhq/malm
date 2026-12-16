import { EvaluationError } from '../../execution/errors.ts';
import { gradingErrors } from '../errors.ts';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { z } from 'zod';
import { isJsonObject, parseJson, type JsonValue } from '@malm/contracts';
import {
  independentJudgmentSchema,
  independentJudgmentSubmissionSchema,
  judgeEvidenceManifestSchema,
  type JudgeEvidenceManifest,
} from '@malm/eval-contracts';
import { resolveEvidencePath } from '../../evidence/utils/read-evidence-file.ts';
import { evidenceDigest } from '../../evidence/review/package-evidence.ts';

/** Check the manifest and every retained body before deriving facts from a snapshot. */
export const verifyReviewEvidence = async (directory: string, snapshotHash: string) => {
  const manifestBytes = await readFile(join(directory, 'manifest.json'));
  if (evidenceDigest(manifestBytes) !== snapshotHash) {
    throw new EvaluationError(gradingErrors.manifestChangedAfterSnapshot());
  }
  const manifest = judgeEvidenceManifestSchema.parse(parseJson(manifestBytes.toString('utf8')));
  for (const source of manifest.sources) {
    if (source.status !== 'available') {
      continue;
    }
    const bytes = await readFile(await resolveEvidencePath(directory, source.path));
    if (bytes.length !== source.bytes || evidenceDigest(bytes) !== source.sha256) {
      throw new EvaluationError(gradingErrors.evidenceChangedAfterSnapshot());
    }
  }
  return manifest;
};

type SubmittedReview = z.infer<typeof independentJudgmentSchema>;
type ManifestSource = Extract<JudgeEvidenceManifest['sources'][number], { status: 'available' }>;
type Citation = SubmittedReview['evidence'][number];

/** The verified evidence directory and its manifest that a review cites. */
export type ReviewSnapshot = { directory: string; manifest: JudgeEvidenceManifest };

const checkLineCitation = (source: ManifestSource, bytes: Buffer, line: number) => {
  if (source.format === 'binary') {
    throw new EvaluationError(gradingErrors.lineCitationNeedsText());
  }
  const lines = bytes.toString('utf8').split(/\r?\n/u);
  if (lines.at(-1) === '') {
    lines.pop();
  }
  if (line > lines.length) {
    throw new EvaluationError(
      gradingErrors.citedLineMissing(source.source_id, String(line), String(lines.length)),
    );
  }
};

const pointerStep = (value: JsonValue, key: string) => {
  if (Array.isArray(value)) {
    return /^(?:0|[1-9]\d*)$/u.test(key) ? value[Number(key)] : undefined;
  }
  return isJsonObject(value) && Object.hasOwn(value, key) ? value[key] : undefined;
};

const checkPointerCitation = (source: ManifestSource, bytes: Buffer, pointer: string) => {
  if (
    source.format !== 'json' ||
    (pointer !== '' && !pointer.startsWith('/')) ||
    /~(?:[^01]|$)/u.test(pointer)
  ) {
    throw new EvaluationError(gradingErrors.jsonPointerInvalid());
  }
  let value = parseJson(bytes.toString('utf8'));
  for (const part of pointer === '' ? [] : pointer.slice(1).split('/')) {
    const next = pointerStep(value, part.replaceAll('~1', '/').replaceAll('~0', '~'));
    if (next === undefined) {
      throw new EvaluationError(gradingErrors.jsonLocationMissing());
    }
    value = next;
  }
};

const checkCitation = (source: ManifestSource, bytes: Buffer, citation: Citation) => {
  if (citation.line !== null) {
    checkLineCitation(source, bytes, citation.line);
  }
  if (citation.pointer !== null) {
    checkPointerCitation(source, bytes, citation.pointer);
  }
};

const checkCitedSourcesAvailable = (review: SubmittedReview, manifest: JudgeEvidenceManifest) => {
  for (const citation of review.evidence) {
    const source = manifest.sources.find((item) => item.source_id === citation.source_id);
    if (!source || source.status !== 'available') {
      throw new EvaluationError(gradingErrors.citedSourceUnknown());
    }
  }
};

const validateAgainstManifest = async (
  review: SubmittedReview,
  expectationId: string,
  { directory, manifest }: ReviewSnapshot,
) => {
  if (review.expectation_id !== expectationId) {
    throw new EvaluationError(gradingErrors.expectationIdDiffers());
  }
  checkCitedSourcesAvailable(review, manifest);
  for (const source of manifest.sources) {
    const citations = review.evidence.filter((item) => item.source_id === source.source_id);
    if (source.status !== 'available' || citations.length === 0) {
      continue;
    }
    const bytes = await readFile(await resolveEvidencePath(directory, source.path));
    for (const citation of citations) {
      checkCitation(source, bytes, citation);
    }
  }
  return review;
};

/** Validate a fresh submission against an already verified snapshot manifest. */
export const validateIndependentSubmission = (
  raw: string,
  expectationId: string,
  snapshot: ReviewSnapshot,
) =>
  validateAgainstManifest(
    independentJudgmentSubmissionSchema.parse(parseJson(raw)),
    expectationId,
    snapshot,
  );

/** Validate a retained version-5 review, including JSON-pointer citations. */
export const validateReviewAgainstManifest = async (
  raw: string,
  expectationId: string,
  snapshot: ReviewSnapshot,
) =>
  validateAgainstManifest(independentJudgmentSchema.parse(parseJson(raw)), expectationId, snapshot);
