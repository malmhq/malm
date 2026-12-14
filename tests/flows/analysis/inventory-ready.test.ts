import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { canonicalJson, parseJson, toJsonValue } from '@malm/contracts';
import { controllerTrialCheckpointSchema } from '@malm/eval-contracts';
import {
  analysisReadySourceCheckpointSchema,
  analysisSourceCheckpointSchema,
} from '../../../apps/api/src/evals/analysis/analysis.schema.ts';
import { readyAnalysisSelection } from '../../../apps/api/src/evals/analysis/ready.ts';
import { selectAnalysisInventory } from '../../../apps/api/src/evals/analysis/selection.ts';
import { trialCapturePrefix } from '../../../apps/api/src/evals/executions/controller/capture/verify.ts';
import { analysisFixture, readySourceAround } from './analysis.fixture.ts';
import { readyRow, storeFor } from './inventory.fixture.ts';

test('ready selection keeps order, counts and the digest over selected trials only', () => {
  const rows = [
    readyRow({ trial_id: 'slot-0', grading_checkpoint_sha256: 'c'.repeat(64) }),
    readyRow({
      trial_id: 'slot-1',
      attempt: 2,
      checkpoint: { key: 'fixture/b', bytes: 128, sha256: 'b'.repeat(64) },
    }),
  ];
  const selection = readyAnalysisSelection(2, rows);
  expect(selection).toStrictEqual({
    source: 'ready',
    selected: 2,
    total: 2,
    sha256: canonicalJson(
      toJsonValue([
        {
          trial_id: 'slot-0',
          attempt: 1,
          checkpoint_sha256: 'a'.repeat(64),
          grading_checkpoint_sha256: 'c'.repeat(64),
        },
        {
          trial_id: 'slot-1',
          attempt: 2,
          checkpoint_sha256: 'b'.repeat(64),
          grading_checkpoint_sha256: null,
        },
      ]),
    ).hash,
    trials: [
      {
        trial_id: 'slot-0',
        attempt: 1,
        checkpoint_sha256: 'a'.repeat(64),
        grading_checkpoint_sha256: 'c'.repeat(64),
      },
      {
        trial_id: 'slot-1',
        attempt: 2,
        checkpoint_sha256: 'b'.repeat(64),
        grading_checkpoint_sha256: null,
      },
    ],
    unavailable: [],
  });
  expect(readyAnalysisSelection(2, rows)).toStrictEqual(selection);
  expect(
    readyAnalysisSelection(
      2,
      rows.map((row) =>
        row.trial_id === 'slot-0' ? { ...row, grading_checkpoint_sha256: 'd'.repeat(64) } : row,
      ),
    ).sha256,
  ).not.toBe(selection.sha256);
});

test('ready selection reports the first blocking reason for every unready slot', () => {
  const selection = readyAnalysisSelection(5, [
    readyRow({ trial_id: 'slot-0' }),
    readyRow({
      trial_id: 'slot-1',
      active: true,
      sanitized: false,
      released: false,
      checkpoint: null,
    }),
    readyRow({ trial_id: 'slot-2', released: false }),
    readyRow({
      trial_id: 'slot-3',
      has_attempt: false,
      sanitized: false,
      released: false,
      checkpoint: null,
    }),
    readyRow({ trial_id: 'slot-4', sanitized: false, released: false }),
  ]);
  expect({
    selected: selection.selected,
    total: selection.total,
    unavailable: selection.unavailable,
  }).toStrictEqual({
    selected: 1,
    total: 5,
    unavailable: [
      { trial_id: 'slot-1', reason: 'running' },
      { trial_id: 'slot-2', reason: 'not_released' },
      { trial_id: 'slot-3', reason: 'no_attempt' },
      { trial_id: 'slot-4', reason: 'not_sanitized' },
    ],
  });
});

test('the stored ready source accepts one entry per selected trial and legacy finalized rows are unchanged', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'malm-analysis-inventory-'));
  try {
    const fixture = await analysisFixture(join(directory, 'fixture'));
    expect(analysisReadySourceCheckpointSchema.parse(fixture.readySource)).toStrictEqual(
      fixture.readySource,
    );
    expect(
      analysisReadySourceCheckpointSchema.safeParse({ ...fixture.readySource, extra: true })
        .success,
    ).toBe(false);
    expect(analysisSourceCheckpointSchema.parse(fixture.source)).toStrictEqual(fixture.source);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('the stored ready source rejects a mismatched digest, entry, grading reference, coverage or evaluation', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'malm-analysis-inventory-'));
  try {
    const fixture = await analysisFixture(join(directory, 'fixture'));
    const source = () => structuredClone(fixture.readySource);
    const rejects = (candidate: ReturnType<typeof source>) => {
      expect(analysisReadySourceCheckpointSchema.safeParse(candidate).success).toBe(false);
    };
    const rehash = (candidate: ReturnType<typeof source>) => {
      candidate.selection.sha256 = canonicalJson(toJsonValue(candidate.selection.trials)).hash;
      return candidate;
    };
    const firstEntry = (candidate: ReturnType<typeof source>) => {
      const entry = candidate.entries[0];
      if (!entry) {
        throw new Error('Fixture ready entry missing.');
      }
      return entry;
    };
    const firstTrial = (candidate: ReturnType<typeof source>) => {
      const trial = candidate.selection.trials[0];
      if (!trial) {
        throw new Error('Fixture ready trial missing.');
      }
      return trial;
    };

    const digest = source();
    digest.selection.sha256 = '0'.repeat(64);
    rejects(digest);

    const trial = source();
    firstEntry(trial).trial_id = 'other-trial';
    rejects(trial);

    const grading = source();
    firstTrial(grading).grading_checkpoint_sha256 = 'a'.repeat(64);
    rejects(rehash(grading));

    const absent = source();
    absent.entries = [];
    absent.selection.selected = 0;
    absent.selection.trials = [];
    rejects(rehash(absent));

    const evaluation = source();
    evaluation.config.evaluation_id = randomUUID();
    rejects(evaluation);

    const extraEntry = source();
    extraEntry.entries.push(structuredClone(firstEntry(extraEntry)));
    rejects(extraEntry);

    const duplicate = source();
    duplicate.entries.push(structuredClone(firstEntry(duplicate)));
    duplicate.selection.trials.push(structuredClone(firstTrial(duplicate)));
    duplicate.selection.selected = 2;
    duplicate.selection.total = Math.max(duplicate.selection.total, 2);
    rejects(rehash(duplicate));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('the selector verifies a frozen ready source with the same per-entry checks', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'malm-analysis-inventory-'));
  try {
    const fixture = await analysisFixture(join(directory, 'fixture'));
    const store = storeFor(new Map([[fixture.native.hash, fixture.native.bytes]]));
    const selection = await selectAnalysisInventory(
      store,
      'fixture',
      fixture.readySource,
      new AbortController().signal,
    );
    const native = controllerTrialCheckpointSchema.parse(
      parseJson(Buffer.from(fixture.native.bytes).toString('utf8')),
    );
    expect(selection.inventory.source_sha256).toBe(fixture.readySelection.sha256);
    expect(selection.inventory.captured_attempts).toBe(1);
    expect(selection.inventory.unavailable).toStrictEqual([]);
    expect(selection.unavailable).toStrictEqual([]);
    expect(selection.trials.map((trial) => trial.entry.trial_id)).toStrictEqual([
      fixture.trial.trial_id,
    ]);
    expect(selection.trials[0]?.prefix).toBe(trialCapturePrefix(native));

    const lineage = readySourceAround(fixture, (checkpoint) => {
      checkpoint.execution_id = randomUUID();
    });
    const lineageSha = lineage.source.entries[0]?.checkpoint?.sha256;
    expect.assert(lineageSha);
    await expect(
      selectAnalysisInventory(
        storeFor(new Map([[lineageSha, lineage.bytes]])),
        'fixture',
        lineage.source,
        new AbortController().signal,
      ),
    ).rejects.toMatchObject({ code: 'ANALYSIS_SELECTION_INVALID' });

    const config = readySourceAround(fixture, (checkpoint) => {
      checkpoint.config_sha256 = '0'.repeat(64);
    });
    const configSha = config.source.entries[0]?.checkpoint?.sha256;
    expect.assert(configSha);
    await expect(
      selectAnalysisInventory(
        storeFor(new Map([[configSha, config.bytes]])),
        'fixture',
        config.source,
        new AbortController().signal,
      ),
    ).rejects.toMatchObject({ code: 'ANALYSIS_SELECTION_INVALID' });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
