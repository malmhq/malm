import { randomUUID } from 'node:crypto';
import { access, readdir, readFile, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { dockerSandboxProvider, InvariantError, parseJson } from '@malm/contracts';
import { providerReviewRecordSchema } from './provider.schema.ts';
import type { Database } from '../../../../database/connection.ts';
import type { EvalAgent, ProviderReviewSandbox } from '@malm/eval-contracts';
import { evalAgentDelivery, providerReviewSandboxSchema } from '@malm/eval-contracts';
import type { ExecutionControllerConfig } from '../config.schema.ts';
import { controllerModelSecret, modelProxyRule } from '../model-secret.ts';
import { readControllerSandboxSelection } from '../sandbox/selection.ts';
import { ensureProviderModelSecret } from '../sandbox/model-secret.ts';
import { providerControl } from '../sandbox/provider-control.ts';
import {
  controllerProviderKeyFile,
  providerKeyPath,
  readSandboxCredentials,
  removeProviderKeyFile,
  sandboxProviderProfile,
  writeProviderKeyFile,
} from '../sandbox/provider-profile.ts';
import { controllerLogger } from '../../../../observability/logger.ts';
import { sandboxProviderUnreachable } from '../sandbox/provider-errors.ts';

const providerReviewRecord = 'provider-review.json';
export const providerPreparationRecord = 'provider-preparation.json';

/** The scratch directory `executeReview` creates for one local review. */
const localReviewScratch =
  /^malm-review-attempt-[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}-[\da-zA-Z]{6}$/u;

/** The directories directly in `path`, or none when it is missing. */
const directoriesIn = async (path: string) =>
  (await readdir(path, { withFileTypes: true }).catch(() => []))
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);

/**
 * A local review names its reviewer, proxy and network's Compose project after its scratch
 * directory, so they stop as a Docker trial's do. An analysis keeps its scratch under `root`, a
 * saved review under its trial. A leftover cannot disturb the next try, so it never holds that up.
 */
const stopLocalReviews = async (config: ExecutionControllerConfig, root: string) => {
  for (const parent of ['', ...(await directoriesIn(root))]) {
    const scratches = await directoriesIn(join(root, parent, 'review-scratch'));
    for (const project of scratches.filter((name) => localReviewScratch.test(name))) {
      const stopped = await providerControl
        .kill(config, { provider: dockerSandboxProvider, sandboxId: project, labels: {} })
        .catch(() => false);
      if (!stopped) {
        controllerLogger.warn({
          event: 'controller_sandbox_leftover_unverified',
          provider: dockerSandboxProvider,
          labels: { 'com.docker.compose.project': project },
        });
      }
    }
  }
};

/**
 * Rerun, never resume: stop every sandbox a review or preparation under `root` started, found by
 * its labels. One whose record or key file is missing started nothing this host can stop.
 */
export const stopProviderReviews = async (config: ExecutionControllerConfig, root: string) => {
  await stopLocalReviews(config, root);
  const files = await readdir(root, { recursive: true }).catch(() => []);
  for (const file of files.filter((name) =>
    [providerReviewRecord, providerPreparationRecord].includes(basename(name)),
  )) {
    const record = providerReviewRecordSchema.parse(
      parseJson(await readFile(join(root, file), 'utf8')),
    );
    const keyFile = controllerProviderKeyFile(config, record.key_file);
    // The child removes the key file once it has exited, which is after its sandbox stopped.
    if (
      await access(keyFile).then(
        () => false,
        () => true,
      )
    ) {
      continue;
    }
    // A provider that cannot find and delete leaves its sandbox to Harbor's own cleanup, unverified.
    const canFind = sandboxProviderProfile(record.provider).canFindAndDelete;
    if (!canFind) {
      controllerLogger.warn({
        event: 'controller_sandbox_leftover_unverified',
        provider: record.provider,
        labels: record.labels,
      });
    }
    const found = canFind
      ? await providerControl.find(config, {
          provider: record.provider,
          labels: record.labels,
          keyFile,
        })
      : null;
    if (
      found &&
      !(await providerControl.kill(config, {
        provider: record.provider,
        sandboxId: found.sandbox_id,
        labels: record.labels,
        keyFile,
      }))
    ) {
      throw sandboxProviderUnreachable(
        'The sandbox provider did not confirm the kill; retry the requeue.',
      );
    }
    controllerLogger.info({
      event: 'controller_sandboxes_stopped_by_label',
      provider: record.provider,
      labels: record.labels,
      stopped: found !== null,
    });
    await removeProviderKeyFile(config, record.key_file);
  }
};

/**
 * Prepare the provider sandbox one saved review or analysis runs in. The model key is
 * pushed to the provider's own secret store and named only by the proxy rule, so the
 * sandbox holds a placeholder; the provider key is written root-only for the helper.
 * The caller removes the key file once the review child has exited.
 */
export const prepareProviderReview = async ({
  config,
  pool,
  scope,
  agent,
  provider,
  directory,
  sessionId,
  signal,
  failWhenFull = false,
}: {
  config: ExecutionControllerConfig;
  pool: Database;
  /** The tenant and execution owning the review. */
  scope: { org_id: string; execution_id: string };
  agent: EvalAgent;
  /** The provider captured when the action started; a change is a different run. */
  provider: string;
  /** The attempt's private directory; the key file lives inside it. */
  directory: string;
  sessionId: string;
  signal: AbortSignal;
  /** Refuse at once on a full provider instead of waiting there, for work that is queued again. */
  failWhenFull?: boolean;
}): Promise<{ sandbox: ProviderReviewSandbox; cleanup: () => Promise<void> }> => {
  const selection = await readControllerSandboxSelection(pool, scope.org_id);
  if (selection.provider !== provider) {
    throw new InvariantError(
      'The organization sandbox changed during the review; retain its original intent.',
    );
  }
  const providerCredentials = await readSandboxCredentials({
    config,
    pool,
    orgId: scope.org_id,
    selection,
  });
  // A plan login is delivered into the sandbox, so only an API key needs the proxy rule.
  const proxied =
    evalAgentDelivery(agent, { headerProxy: sandboxProviderProfile(provider).keepsKeyOut }) ===
    'proxy';
  const secret = proxied
    ? await controllerModelSecret({
        pool,
        keysFile: config.SECRET_KEYS_FILE,
        orgId: scope.org_id,
        agent,
      })
    : undefined;
  const name = secret
    ? await ensureProviderModelSecret({
        config,
        orgId: scope.org_id,
        sandbox: selection,
        secret,
        providerCredentials,
        signal,
      })
    : undefined;
  const keyFile = providerKeyPath(directory);
  const sandbox = providerReviewSandboxSchema.parse({
    protocol: 'controller_provider_review_v1',
    provider: selection.provider,
    sandbox_timeout_sec: config.CONTROLLER_SANDBOX_TIMEOUT_SEC,
    labels: {
      'malm.io/org': scope.org_id,
      'malm.io/execution': scope.execution_id,
      'malm.io/purpose': 'review',
      // One review per label set, so a requeue stops exactly this sandbox.
      'malm.io/review': sessionId,
      ...(failWhenFull ? { 'malm.io/room-wait': 'none' } : {}),
    },
    ...(secret && name ? { model_secret: { name, ...modelProxyRule(secret.provider) } } : {}),
    key_file: keyFile,
    // A fresh name each launch: a requeued review must not collide with a sandbox a crash left running.
    session_id: randomUUID(),
  });
  // The record names the path before the value exists, so a crash never leaves an unreferenced key.
  await writeProviderKeyFile(directory, providerCredentials);
  return {
    sandbox,
    cleanup: () => removeProviderKeyFile(config, keyFile),
  };
};

/**
 * Prepare a provider review and record its labels beside the key file, so a requeue can find and
 * stop the sandbox its child created.
 */
export const startProviderReview = async (input: Parameters<typeof prepareProviderReview>[0]) => {
  const review = await prepareProviderReview(input);
  const { provider, labels, key_file: keyFile } = review.sandbox;
  await writeFile(
    join(input.directory, providerReviewRecord),
    JSON.stringify({ provider, labels, key_file: keyFile }),
    { mode: 0o600 },
  );
  return review;
};
