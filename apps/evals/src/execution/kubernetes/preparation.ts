import { dirname, join } from 'node:path';
import { parseJson } from '@malm/contracts';
import {
  preparationImageExportSchema,
  controllerPreparationInvocationSchema,
  preparedEvalCandidateSchema,
  preparationOptionsFromRequest,
} from '@malm/eval-contracts';
import type { z } from 'zod';
import { readBoundedStdin } from '../../runtime/bounded-stdin.ts';
import { runPreparationRequest } from '../../supervision/preparation/run.ts';
import { prepareEvaluation } from '../../preparation/prepare.ts';
import {
  optionalResourceFile,
  resourceDirectory,
} from '../../preparation/docker/resource-files.ts';
import { optionalControllerFile } from '../../supervision/controller/files.ts';
import {
  finishPreparationPod,
  podPreparationObservation,
  PreparationPodError,
} from '../../preparation/pod-mode.ts';

type PreparationRequest = z.infer<typeof controllerPreparationInvocationSchema>['request'];

/** The controller's own container has the Docker socket but no builder pod. */
const controllerLocal = process.argv.includes('--controller-local');

const shutdown = new AbortController();
const stop = () => {
  shutdown.abort();
};
// A local child is disposable and has no scoped cleanup to run: the controller's
// SIGTERM must end it, not be swallowed while a Docker build continues.
if (!controllerLocal) {
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
}

/**
 * Prepare in this container from the same request the pod entry receives. No
 * scoped options are passed, so preparation reaches the local Docker daemon and
 * records its candidate instead of exporting an image and a pod stop proof.
 */
const prepareLocally = async (request: PreparationRequest) => {
  if (request.frozen_baseline) {
    throw new Error('A local preparation cannot reuse a frozen baseline.');
  }
  const candidate = await prepareEvaluation(request.input_directory, request.config, {
    environment: request.environment ?? {},
    protectedAddresses: request.protected_addresses ?? [],
    onProgress: (stage) => {
      process.stderr.write(
        `${JSON.stringify({ malm_preparation_progress: { stage, started_at: new Date().toISOString() } })}\n`,
      );
    },
  });
  process.stdout.write(JSON.stringify(candidate) + '\n');
};

/** The pod's own refusal, kept off the controller log and never the pod's own stop. */
const podRefusal = (error: unknown): { refusal_code?: string; message: string } => ({
  ...(error instanceof PreparationPodError ? { refusal_code: error.code } : {}),
  message: error instanceof Error ? error.message : 'Pod preparation failed.',
});

/**
 * The pod entry: build the image where the builder pod can and report the stop
 * the controller separately proves from its UID-checked pod deletion.
 */
const prepareInPod = async (request: PreparationRequest) => {
  const options = preparationOptionsFromRequest(request);
  const facts = resourceDirectory(options);
  const release = dirname(import.meta.dirname);
  let podReport: { refusal_code?: string; message?: string } = {};
  try {
    await runPreparationRequest(request, release, shutdown.signal);
  } catch (error) {
    podReport = podRefusal(error);
    process.stderr.write(JSON.stringify({ error: podReport.message }) + '\n');
  }
  // A report is prepared only for a clean run; the controller separately
  // checks the exit it observed matches the receipt before it commits.
  const report = await finishPreparationPod(
    options,
    (podReport.refusal_code ?? podReport.message) ? podReport : { exit_code: 0 },
  );
  const candidate = await optionalControllerFile(
    join(options.directory, 'prepared-candidate.json'),
    preparedEvalCandidateSchema,
  );
  const exported = await optionalResourceFile(
    join(facts, 'image-export.json'),
    preparationImageExportSchema,
  );
  process.stdout.write(
    JSON.stringify(
      podPreparationObservation(options, report, candidate?.value ?? null, exported?.value ?? null),
    ) + '\n',
  );
};

try {
  const input = await readBoundedStdin(1024 ** 2, 'Preparation invocation exceeds its allowance.');
  const invocation = controllerPreparationInvocationSchema.parse(parseJson(input));
  const request = invocation.request;
  if (invocation.operation !== 'prepare') {
    throw new PreparationPodError(
      'PREPARATION_POD_OBSERVE_UNAVAILABLE',
      'Preparation recovery reads the coordinator pod journal; there is no observe entry.',
    );
  }
  if (controllerLocal) {
    await prepareLocally(request);
  } else {
    if (request.image_export !== 'oci_v1' || request.frozen_baseline) {
      throw new Error('Portable preparation requires a new owned OCI export.');
    }
    await prepareInPod(request);
  }
} catch (error) {
  process.stderr.write(
    JSON.stringify(
      error instanceof PreparationPodError
        ? { error: error.code, message: error.message }
        : {
            error: 'PREPARATION_FAILED',
            // Keep the actionable cause (a checksum mismatch, a missing source
            // file); the CLI shows it instead of a bare retry hint.
            ...(error instanceof Error ? { message: error.message } : {}),
          },
    ) + '\n',
  );
  process.exitCode = 1;
} finally {
  if (!controllerLocal) {
    process.removeListener('SIGTERM', stop);
    process.removeListener('SIGINT', stop);
  }
}
