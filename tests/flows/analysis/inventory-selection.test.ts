import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, vi } from 'vitest';
import { canonicalJson, toJsonValue } from '@malm/contracts';
import { selectAnalysisInventory } from '../../../apps/api/src/evals/analysis/selection.ts';
import { analysisFixture } from './analysis.fixture.ts';
import {
  orderByCodePoint,
  storeFor,
  unavailableEntry,
  withNative,
  withPage,
} from './inventory.fixture.ts';

test('preview and staging select the same ordered inventory without mutating storage', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'malm-analysis-inventory-'));
  try {
    const fixture = await analysisFixture(join(directory, 'fixture'));
    const store = storeFor(
      new Map([
        [fixture.page.hash, fixture.page.bytes],
        [fixture.native.hash, fixture.native.bytes],
      ]),
    );
    const signal = new AbortController().signal;
    const preview = await selectAnalysisInventory(fixture.source, {
      store: store,
      bucket: 'fixture',
      signal: signal,
    });
    const grant = vi.fn(() => Promise.resolve());
    const staging = await selectAnalysisInventory(fixture.source, {
      store: store,
      bucket: 'fixture',
      signal: signal,
      grant: grant,
    });
    expect(staging).toStrictEqual(preview);
    expect(grant).toHaveBeenCalled();
    expect(store.writeStaging.mock.calls).toStrictEqual([]);
    expect(store.putJson.mock.calls).toStrictEqual([]);
    expect(store.verify.mock.calls).toStrictEqual([]);
    expect(store.seal.mock.calls).toStrictEqual([]);
    expect(store.readJson.mock.calls).toStrictEqual([]);
    const digest = canonicalJson(
      toJsonValue({
        trials: preview.trials.map((trial) => ({
          trial_id: trial.entry.trial_id,
          attempt: trial.entry.attempt,
          checkpoint_sha256: trial.entry.checkpoint?.sha256 ?? null,
          grading_checkpoint_sha256: trial.entry.grading_revision?.checkpoint.sha256 ?? null,
          files: trial.files.map((file) => ({
            path: file.path,
            bytes: file.bytes,
            sha256: file.sha256,
          })),
        })),
        unavailable: [],
      }),
    ).hash;
    expect(preview.inventory.sha256).toBe(digest);
    expect(preview.inventory).toStrictEqual({
      source_sha256: fixture.source.checkpoint.sha256,
      captured_attempts: 1,
      unavailable_attempts: 0,
      files: fixture.files.length,
      bytes: fixture.files.reduce((total, file) => total + file.bytes, 0),
      sha256: digest,
      unavailable: [],
    });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('the selector excludes only the duplicate derived report HTML', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'malm-analysis-inventory-'));
  try {
    const fixture = await analysisFixture(join(directory, 'fixture'));
    const report = 'results/revisions/revision-1/report.html';
    const kept = 'evidence/report.html';
    const rebuilt = withNative(fixture, (native) => {
      native.files.push(
        { path: report, bytes: 64, sha256: 'a'.repeat(64) },
        { path: kept, bytes: 32, sha256: 'b'.repeat(64) },
      );
    });
    const inventory = await selectAnalysisInventory(rebuilt.source, {
      store: storeFor(
        new Map([
          [rebuilt.page.hash, rebuilt.page.bytes],
          [rebuilt.native.hash, rebuilt.native.bytes],
        ]),
      ),
      bucket: 'fixture',
      signal: new AbortController().signal,
    });
    expect(inventory.inventory.files).toBe(fixture.files.length + 1);
    const expectedPaths = [...fixture.files.map((file) => file.path), kept].toSorted(
      orderByCodePoint,
    );
    expect(inventory.trials[0]?.files.map((file) => file.path)).toStrictEqual(expectedPaths);
    expect(inventory.inventory.bytes).toBe(
      fixture.files.reduce((total, file) => total + file.bytes, 0) + 32,
    );
    expect(inventory.trials[0]?.files.some((file) => file.path === report)).toBe(false);
    expect(inventory.trials[0]?.files.some((file) => file.path === kept)).toBe(true);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('the selector rejects changed page identity with a stable code', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'malm-analysis-inventory-'));
  try {
    const fixture = await analysisFixture(join(directory, 'fixture'));
    const changed = withPage(fixture, (page) => {
      page.selection_sha256 = 'e'.repeat(64);
    });
    await expect(
      selectAnalysisInventory(changed.source, {
        store: storeFor(new Map([[changed.page.hash, changed.page.bytes]])),
        bucket: 'fixture',
        signal: new AbortController().signal,
      }),
    ).rejects.toMatchObject({ code: 'ANALYSIS_SELECTION_INVALID' });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('unavailable attempts are counted and listed separately from captured attempts', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'malm-analysis-inventory-'));
  try {
    const fixture = await analysisFixture(join(directory, 'fixture'));
    const rebuilt = withPage(
      fixture,
      (page) => {
        page.entries.push(unavailableEntry(1, 3), unavailableEntry(2, 4));
      },
      (manifest) => {
        manifest.result_entries = 3;
        manifest.progress.total = 3;
        manifest.progress.completed = 1;
        manifest.progress.failed = 2;
      },
    );
    const selection = await selectAnalysisInventory(rebuilt.source, {
      store: storeFor(
        new Map([
          [rebuilt.page.hash, rebuilt.page.bytes],
          [fixture.native.hash, fixture.native.bytes],
        ]),
      ),
      bucket: 'fixture',
      signal: new AbortController().signal,
    });
    expect(selection.inventory.captured_attempts).toBe(1);
    expect(selection.inventory.unavailable_attempts).toBe(2);
    expect(selection.inventory.unavailable).toStrictEqual([
      {
        trial_id: 'unavailable-1',
        attempt: 3,
        ordinal: 1,
        status: 'failed',
      },
      {
        trial_id: 'unavailable-2',
        attempt: 4,
        ordinal: 2,
        status: 'failed',
      },
    ]);
    expect(selection.unavailable.map((entry) => entry.trial_id)).toStrictEqual([
      'unavailable-1',
      'unavailable-2',
    ]);
    expect(selection.trials.map((trial) => trial.entry.trial_id)).toStrictEqual([
      fixture.trial.trial_id,
    ]);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
