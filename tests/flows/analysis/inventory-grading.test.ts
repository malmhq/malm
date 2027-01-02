import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { ApiError, canonicalJson, parseJson, sha256, toJsonValue } from '@malm/contracts';
import {
  controllerActionClaimSchema,
  controllerSavedTrialCheckpointSchema,
  controllerTrialCheckpointSchema,
} from '@malm/eval-contracts';
import {
  analysisFailureMessage,
  selectAnalysisInventory,
} from '../../../apps/api/src/evals/analysis/selection.ts';
import { capturePrefix } from '../../../apps/api/src/evals/execution-workers/evidence/allocation.ts';
import { controllerSavedKey } from '../../../apps/api/src/evals/results/controller-saved.ts';
import { trialCaptureKey } from '../../../apps/api/src/evals/executions/controller/capture/verify.ts';
import { analysisFixture } from './analysis.fixture.ts';
import { meteredStore, orderByCodePoint, storeFor, withPage } from './inventory.fixture.ts';

test('an acknowledged grading revision supplies the selected files and prefix', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'malm-analysis-inventory-'));
  try {
    const fixture = await analysisFixture(join(directory, 'fixture'));
    const native = controllerTrialCheckpointSchema.parse(
      parseJson(Buffer.from(fixture.native.bytes).toString('utf8')),
    );
    const nativeEncoded = canonicalJson(toJsonValue(native));
    const scope = controllerActionClaimSchema.strip().parse(fixture.source.manifest);
    const grade = {
      path: `grades/${native.trial_id}/revision.json`,
      bytes: 128,
      sha256: sha256(Buffer.from('revision')),
    };
    const revisionScope = {
      ...scope,
      request_id: randomUUID(),
      action_revision: native.action_revision + 1,
    };
    const attempt = native.attempts[0];
    if (!attempt) {
      throw new Error('Fixture native attempt missing.');
    }
    const baseline = controllerSavedTrialCheckpointSchema.parse({
      ...revisionScope,
      protocol: 'controller_saved_trial_v1',
      action: 'grade',
      source_checkpoint: {
        key: trialCaptureKey(native, nativeEncoded.hash),
        bytes: nativeEncoded.bytes.length,
        sha256: nativeEncoded.hash,
      },
      source: native,
      attempt: { ...attempt, grade: grade.path },
      files: [...native.files, grade],
    });
    const baselineEncoded = canonicalJson(toJsonValue(baseline));
    const head = {
      ...revisionScope,
      protocol: 'controller_saved_trial_head_v1' as const,
      grade_id: randomUUID(),
      trial_id: native.trial_id,
      attempt: native.attempt,
      source_sha256: nativeEncoded.hash,
      checkpoint: {
        key: controllerSavedKey(
          revisionScope,
          { trial_id: native.trial_id, attempt: native.attempt },
          baselineEncoded.hash,
        ),
        bytes: baselineEncoded.bytes.length,
        sha256: baselineEncoded.hash,
      },
      grade_sha256: grade.sha256,
      verdict: 'passed' as const,
    };
    const rebuilt = withPage(
      fixture,
      (page) => {
        page.action_revision = revisionScope.action_revision;
        const entry = page.entries[0];
        if (!entry) {
          throw new Error('Fixture page entry missing.');
        }
        entry.grading_revision = head;
      },
      (manifest) => {
        manifest.action_revision = revisionScope.action_revision;
      },
    );
    const { store, grant, served, charged } = meteredStore(
      new Map([
        [rebuilt.page.hash, rebuilt.page.bytes],
        [fixture.native.hash, fixture.native.bytes],
        [baselineEncoded.hash, baselineEncoded.bytes],
      ]),
    );
    const selection = await selectAnalysisInventory(rebuilt.source, {
      store,
      bucket: 'fixture',
      signal: new AbortController().signal,
      grant,
    });
    // The page, the trial's own checkpoint and its graded one.
    expect(served.operations).toBe(3);
    expect(charged).toStrictEqual(served);
    expect(selection.trials[0]?.baseline).toStrictEqual(baseline);
    expect(selection.trials[0]?.files).toStrictEqual(
      [...native.files, grade].toSorted((left, right) => orderByCodePoint(left.path, right.path)),
    );
    expect(selection.trials[0]?.prefix).toBe(
      capturePrefix({
        org_id: scope.org_id,
        evaluation_id: scope.evaluation_id,
        id: scope.execution_id,
      }),
    );
    expect(selection.inventory.files).toBe(native.files.length + 1);
    expect(selection.inventory.bytes).toBe(
      native.files.reduce((total, file) => total + file.bytes, 0) + grade.bytes,
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('reports no captured attempts instead of a source mismatch', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'malm-analysis-inventory-'));
  try {
    const fixture = await analysisFixture(join(directory, 'fixture'));
    const rebuilt = withPage(fixture, (page) => {
      const entry = page.entries[0];
      if (!entry) {
        throw new Error('Fixture page entry missing.');
      }
      entry.checkpoint = null;
      entry.task_may_have_started = false;
      entry.status = 'failed';
    });
    const failure = await selectAnalysisInventory(rebuilt.source, {
      store: storeFor(new Map([[rebuilt.page.hash, rebuilt.page.bytes]])),
      bucket: 'fixture',
      signal: new AbortController().signal,
    }).catch((error: unknown) => error);
    if (!(failure instanceof ApiError)) {
      throw new Error('Expected an analysis selection ApiError.');
    }
    expect(failure).toMatchObject({ code: 'ANALYSIS_SELECTION_INVALID' });
    expect(failure.message).toContain('No captured attempts are available for analysis');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('known preparation failures keep their stable code and message', () => {
  expect(
    analysisFailureMessage(
      new ApiError({
        status: 409,
        code: 'ANALYSIS_SOURCE_STALE',
        message: 'The selected result changed.',
      }),
    ),
  ).toBe('ANALYSIS_SOURCE_STALE: The selected result changed.');
  expect(
    analysisFailureMessage(
      new ApiError({
        status: 409,
        code: 'ANALYSIS_SELECTION_TOO_LARGE',
        message: 'Retained input is too large.',
      }),
    ),
  ).toBe('ANALYSIS_SELECTION_TOO_LARGE: Retained input is too large.');
  expect(analysisFailureMessage(new Error('internal database password'))).toBe(
    'Analysis preparation failed; no model was launched. Inspect the retained controller diagnostics.',
  );
  expect(analysisFailureMessage(new Error('internal database password'), true)).toBe(
    'Analysis failed while saving its result, after the analyst was launched. Inspect the retained controller diagnostics.',
  );
});
