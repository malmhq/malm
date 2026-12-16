import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import type { z } from 'zod';
import { canonicalJson, sha256, toJsonValue } from '@malm/contracts';
import {
  analysisInputLimits,
  controllerActionClaimSchema,
  controllerResultPageSchema,
} from '@malm/eval-contracts';
import { analysisSourceCheckpointSchema } from '../../../apps/api/src/evals/analysis/analysis.schema.ts';
import { selectAnalysisInventory } from '../../../apps/api/src/evals/analysis/selection.ts';
import { controllerReportKey } from '../../../apps/api/src/evals/executions/controller/actions/report.ts';
import { analysisFixture } from './analysis.fixture.ts';
import { readPage, storeFor, unavailableEntry, withNative } from './inventory.fixture.ts';

test('accepts exactly 500 attempts and rejects 501', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'malm-analysis-inventory-'));
  try {
    const fixture = await analysisFixture(join(directory, 'fixture'));
    const scope = controllerActionClaimSchema.strip().parse(fixture.source.manifest);
    const sourceFor = (count: number) => {
      const captured = readPage(fixture).entries[0];
      if (!captured) {
        throw new Error('Fixture page entry missing.');
      }
      const entries = [
        captured,
        ...Array.from({ length: count - 1 }, (_, index) => unavailableEntry(index + 1, index + 3)),
      ];
      const chunks = Array.from({ length: Math.ceil(entries.length / 100) }, (_, index) =>
        entries.slice(index * 100, index * 100 + 100),
      );
      const bodies = new Map([[fixture.native.hash, fixture.native.bytes]]);
      const pages: Array<z.infer<typeof controllerResultPageSchema>['next']> = [];
      let next: z.infer<typeof controllerResultPageSchema>['next'] = null;
      for (let index = chunks.length - 1; index >= 0; index--) {
        const encodedPage = canonicalJson(
          toJsonValue(
            controllerResultPageSchema.parse({
              ...scope,
              protocol: 'controller_result_page_v1',
              selection_sha256: fixture.source.manifest.selection_sha256,
              entries: chunks[index],
              next,
            }),
          ),
        );
        next = {
          key: controllerReportKey(scope, encodedPage.hash, 'page'),
          bytes: encodedPage.bytes.length,
          sha256: encodedPage.hash,
        };
        bodies.set(encodedPage.hash, encodedPage.bytes);
        pages.push(next);
      }
      const first = pages.at(-1);
      if (!first) {
        throw new Error('Fixture result page missing.');
      }
      const manifest = structuredClone(fixture.source.manifest);
      manifest.result_entries = count;
      manifest.result_pages = first;
      manifest.progress.total = count;
      manifest.progress.completed = 1;
      manifest.progress.failed = count - 1;
      const encodedManifest = canonicalJson(toJsonValue(manifest));
      return {
        bodies,
        source: analysisSourceCheckpointSchema.parse({
          config: fixture.source.config,
          manifest,
          checkpoint: {
            key: fixture.source.checkpoint.key,
            bytes: encodedManifest.bytes.length,
            sha256: encodedManifest.hash,
          },
        }),
      };
    };
    const accepted = sourceFor(analysisInputLimits.attempts);
    const selection = await selectAnalysisInventory(accepted.source, {
      store: storeFor(accepted.bodies),
      bucket: 'fixture',
      signal: new AbortController().signal,
    });
    expect(selection.inventory.captured_attempts).toBe(1);
    expect(selection.inventory.unavailable_attempts).toBe(analysisInputLimits.attempts - 1);
    const rejected = sourceFor(analysisInputLimits.attempts + 1);
    await expect(
      selectAnalysisInventory(rejected.source, {
        store: storeFor(rejected.bodies),
        bucket: 'fixture',
        signal: new AbortController().signal,
      }),
    ).rejects.toMatchObject({ code: 'ANALYSIS_SELECTION_TOO_LARGE' });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('accepts exactly 128 MiB and rejects one byte more', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'malm-analysis-inventory-'));
  try {
    const fixture = await analysisFixture(join(directory, 'fixture'));
    const used = fixture.files.reduce((total, file) => total + file.bytes, 0);
    const atLimit = withNative(fixture, (native) => {
      native.files.push({
        path: 'evidence/boundary.bin',
        bytes: analysisInputLimits.bytes - used,
        sha256: sha256(Buffer.from('at-limit')),
      });
    });
    const selection = await selectAnalysisInventory(atLimit.source, {
      store: storeFor(
        new Map([
          [atLimit.page.hash, atLimit.page.bytes],
          [atLimit.native.hash, atLimit.native.bytes],
        ]),
      ),
      bucket: 'fixture',
      signal: new AbortController().signal,
    });
    expect(selection.inventory.bytes).toBe(analysisInputLimits.bytes);
    const overLimit = withNative(fixture, (native) => {
      native.files.push({
        path: 'evidence/boundary.bin',
        bytes: analysisInputLimits.bytes - used + 1,
        sha256: sha256(Buffer.from('over-limit')),
      });
    });
    await expect(
      selectAnalysisInventory(overLimit.source, {
        store: storeFor(
          new Map([
            [overLimit.page.hash, overLimit.page.bytes],
            [overLimit.native.hash, overLimit.native.bytes],
          ]),
        ),
        bucket: 'fixture',
        signal: new AbortController().signal,
      }),
    ).rejects.toMatchObject({ code: 'ANALYSIS_SELECTION_TOO_LARGE' });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
