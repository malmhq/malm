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
    throw new Error('The evidence manifest changed after snapshot publication.');
  }
  const manifest = judgeEvidenceManifestSchema.parse(parseJson(manifestBytes.toString('utf8')));
  for (const source of manifest.sources) {
    if (source.status !== 'available') {
      continue;
    }
    const bytes = await readFile(await resolveEvidencePath(directory, source.path));
    if (bytes.length !== source.bytes || evidenceDigest(bytes) !== source.sha256) {
      throw new Error('Evidence changed after snapshot publication.');
    }
  }
  return manifest;
};

type SubmittedReview = z.infer<typeof independentJudgmentSchema>;
type ReviewCitation = SubmittedReview['evidence'][number];
type ManifestSource = Extract<JudgeEvidenceManifest['sources'][number], { status: 'available' }>;

/** Where a submitted review is checked: its expectation, the evidence directory and the manifest. */
export interface ReviewContext {
  expectationId: string;
  directory: string;
  manifest: JudgeEvidenceManifest;
}

const checkLineCitation = (line: number, source: ManifestSource, bytes: Buffer) => {
  if (source.format === 'binary') {
    throw new Error('Line citations require a textual source.');
  }
  const lines = bytes.toString('utf8').split(/\r?\n/u);
  if (lines.at(-1) === '') {
    lines.pop();
  }
  if (line > lines.length) {
    throw new Error(
      `The cited line does not exist (${source.source_id} line ${String(line)}; that source has ${String(lines.length)} ${lines.length === 1 ? 'line' : 'lines'}).`,
    );
  }
};

const pointerStep = (value: JsonValue, key: string) => {
  if (Array.isArray(value)) {
    return /^(?:0|[1-9]\d*)$/u.test(key) ? value[Number(key)] : undefined;
  }
  return isJsonObject(value) && Object.hasOwn(value, key) ? value[key] : undefined;
};

const checkPointerCitation = (pointer: string, source: ManifestSource, bytes: Buffer) => {
  if (
    source.format !== 'json' ||
    (pointer !== '' && !pointer.startsWith('/')) ||
    /~(?:[^01]|$)/u.test(pointer)
  ) {
    throw new Error('The citation is not a valid JSON pointer for this source.');
  }
  let value = parseJson(bytes.toString('utf8'));
  for (const part of pointer === '' ? [] : pointer.slice(1).split('/')) {
    const next = pointerStep(value, part.replaceAll('~1', '/').replaceAll('~0', '~'));
    if (next === undefined) {
      throw new Error('The cited JSON location does not exist.');
    }
    value = next;
  }
};

const checkCitation = (citation: ReviewCitation, source: ManifestSource, bytes: Buffer) => {
  if (citation.line !== null) {
    checkLineCitation(citation.line, source, bytes);
  }
  if (citation.pointer !== null) {
    checkPointerCitation(citation.pointer, source, bytes);
  }
};

const checkCitedSources = (review: SubmittedReview, manifest: JudgeEvidenceManifest) => {
  for (const citation of review.evidence) {
    const source = manifest.sources.find((item) => item.source_id === citation.source_id);
    if (!source || source.status !== 'available') {
      throw new Error('The reviewer cited an unknown or unavailable source.');
    }
  }
};

const validateAgainstManifest = async (review: SubmittedReview, context: ReviewContext) => {
  if (review.expectation_id !== context.expectationId) {
    throw new Error('The reviewer returned a different expectation ID.');
  }
  checkCitedSources(review, context.manifest);
  for (const source of context.manifest.sources) {
    const citations = review.evidence.filter((item) => item.source_id === source.source_id);
    if (source.status !== 'available' || citations.length === 0) {
      continue;
    }
    const bytes = await readFile(await resolveEvidencePath(context.directory, source.path));
    for (const citation of citations) {
      checkCitation(citation, source, bytes);
    }
  }
  return review;
};

/** Validate the complete frozen snapshot and a fresh submission against the reviewer schema. */
export const validateIndependentReview = async (
  raw: string,
  context: Omit<ReviewContext, 'manifest'> & { snapshotHash: string },
) => {
  const manifest = await verifyReviewEvidence(context.directory, context.snapshotHash);
  return validateIndependentSubmission(raw, {
    expectationId: context.expectationId,
    directory: context.directory,
    manifest,
  });
};

/** Validate a fresh submission against an already verified snapshot manifest. */
export const validateIndependentSubmission = (raw: string, context: ReviewContext) =>
  validateAgainstManifest(independentJudgmentSubmissionSchema.parse(parseJson(raw)), context);

/** Validate a retained version-5 review, including JSON-pointer citations. */
export const validateReviewAgainstManifest = async (raw: string, context: ReviewContext) =>
  validateAgainstManifest(independentJudgmentSchema.parse(parseJson(raw)), context);
