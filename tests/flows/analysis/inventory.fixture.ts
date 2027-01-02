import { Readable } from 'node:stream';
import { vi, type Mock } from 'vitest';
import type { z } from 'zod';
import { canonicalJson, parseJson, toJsonValue } from '@malm/contracts';
import {
  controllerResultEntrySchema,
  controllerResultPageSchema,
  controllerTrialCheckpointSchema,
} from '@malm/eval-contracts';
import { analysisSourceCheckpointSchema } from '../../../apps/api/src/evals/analysis/analysis.schema.ts';
import { controllerReportKey } from '../../../apps/api/src/evals/executions/controller/actions/report.ts';
import { trialCaptureKey } from '../../../apps/api/src/evals/executions/controller/capture/verify.ts';
import type { analysisFixture } from './analysis.fixture.ts';

interface MetadataStore {
  readVerified: (reference: { sha256: string }) => Promise<Readable>;
  writeStaging: Mock;
  verify: Mock;
  seal: Mock;
  deleteStaging: Mock;
  putJson: Mock;
  readJson: Mock;
  close: Mock;
}

export const storeFor = (bodies: Map<string, Uint8Array>): MetadataStore => ({
  readVerified: (reference: { sha256: string }) => {
    const body = bodies.get(reference.sha256);
    if (!body) {
      throw new Error('Unexpected metadata read.');
    }
    return Promise.resolve(Readable.from([Buffer.from(body)]));
  },
  writeStaging: vi.fn(),
  verify: vi.fn(),
  seal: vi.fn(),
  deleteStaging: vi.fn(),
  putJson: vi.fn(),
  readJson: vi.fn(),
  close: vi.fn(),
});

/** A store that adds up what it really serves, and a grant that adds up what is charged. */
export const meteredStore = (bodies: Map<string, Uint8Array>) => {
  const store = storeFor(bodies);
  const served = { bytes: 0, operations: 0 };
  const charged = { bytes: 0, operations: 0 };
  return {
    served,
    charged,
    store: {
      ...store,
      readVerified: async (reference: { sha256: string }) => {
        const body = await store.readVerified(reference);
        served.bytes += bodies.get(reference.sha256)?.length ?? 0;
        served.operations += 1;
        return body;
      },
    },
    grant: (bytes: number, operations: number) => {
      charged.bytes += bytes;
      charged.operations += operations;
      return Promise.resolve();
    },
  };
};

export type Fixture = Awaited<ReturnType<typeof analysisFixture>>;
export const readPage = (fixture: Fixture) =>
  controllerResultPageSchema.parse(parseJson(Buffer.from(fixture.page.bytes).toString('utf8')));
export const sourceAround = (
  fixture: Fixture,
  page: z.infer<typeof controllerResultPageSchema>,
  mutateManifest?: (manifest: Fixture['source']['manifest']) => void,
) => {
  const encodedPage = canonicalJson(toJsonValue(controllerResultPageSchema.parse(page)));
  const manifest = structuredClone(fixture.source.manifest);
  mutateManifest?.(manifest);
  manifest.result_pages = {
    key: controllerReportKey(manifest, encodedPage.hash, 'page'),
    bytes: encodedPage.bytes.length,
    sha256: encodedPage.hash,
  };
  const encodedManifest = canonicalJson(toJsonValue(manifest));
  return {
    page: encodedPage,
    source: analysisSourceCheckpointSchema.parse({
      config: fixture.source.config,
      manifest,
      checkpoint: {
        key: 'fixture/parent',
        bytes: encodedManifest.bytes.length,
        sha256: encodedManifest.hash,
      },
    }),
  };
};

/** Rebuild the fixture's page, parent and source around one changed native capture. */
export const withNative = (
  fixture: Fixture,
  mutate: (native: z.infer<typeof controllerTrialCheckpointSchema>) => void,
) => {
  const native = controllerTrialCheckpointSchema.parse(
    parseJson(Buffer.from(fixture.native.bytes).toString('utf8')),
  );
  mutate(native);
  const encodedNative = canonicalJson(toJsonValue(native));
  const page = readPage(fixture);
  const entry = page.entries[0];
  if (!entry) {
    throw new Error('Fixture page entry missing.');
  }
  entry.checkpoint = {
    key: trialCaptureKey(native, encodedNative.hash),
    bytes: encodedNative.bytes.length,
    sha256: encodedNative.hash,
  };
  return {
    native: encodedNative,
    ...sourceAround(fixture, page),
  };
};

export const withPage = (
  fixture: Fixture,
  mutate: (page: z.infer<typeof controllerResultPageSchema>) => void,
  mutateManifest?: (manifest: Fixture['source']['manifest']) => void,
) => {
  const page = readPage(fixture);
  mutate(page);
  return sourceAround(fixture, page, mutateManifest);
};

export const orderByCodePoint = (left: string, right: string) =>
  Number(left > right) - Number(left < right);

export const unavailableEntry = (ordinal: number, attempt: number) =>
  controllerResultEntrySchema.parse({
    trial_id: `unavailable-${String(ordinal)}`,
    scenario_id: 'scenario-0',
    coding_agent_index: 0,
    repetition: 1,
    attempt,
    ordinal,
    status: 'failed',
    task_may_have_started: false,
    checkpoint: null,
  });
