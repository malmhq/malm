import { createTelemetry } from '../../../observability/telemetry.ts';
import { openDatabase } from '../../../database/client.ts';
import { createObjectStore } from '@malm/object-storage';
import { createPublicationReconciler } from '../reconcile.ts';
import { publicationSecretResolver, requirePublicationVault } from './secrets.ts';
import { startHealthServer } from '../../../operations/health-server.ts';
import { readinessPorts } from '../../../operations/operations.schema.ts';
import { publisherConfigSchema } from './runtime.schema.ts';

import { loadSecretCipher } from '../../../secrets/encryption.ts';
import { publisherLogger } from '../../../observability/logger.ts';
import { InvariantError } from '@malm/contracts';
const config = publisherConfigSchema.parse(process.env);
const secrets = await loadSecretCipher(config.SECRET_KEYS_FILE);
const shutdown = new AbortController();
const operator = openDatabase(config.DISPATCH_DATABASE_URL, {
  poolSize: config.DATABASE_POOL_SIZE,
  service: 'report-publisher',
});
const apiPool = openDatabase(config.DATABASE_URL, {
  poolSize: config.DATABASE_POOL_SIZE,
  service: 'report-publisher',
});
const telemetry = createTelemetry({
  serviceName: 'malm-report-publisher',
  logger: publisherLogger,
});
const store = createObjectStore(
  {
    endpoint: config.S3_ENDPOINT,
    region: config.S3_REGION,
    accessKeyId: config.S3_ACCESS_KEY_ID,
    secretAccessKey: config.S3_SECRET_ACCESS_KEY,
  },
  telemetry.operations,
);
const reconcile = createPublicationReconciler({
  operator,
  apiPool,
  store,
  privateBucket: config.S3_BUCKET,
  publicationBucket: config.S3_PUBLICATION_BUCKET,
  options: {
    resolveSecrets: publicationSecretResolver({
      tenant: apiPool,
      store,
      bucket: config.S3_BUCKET,
      ...(secrets ? { secrets } : {}),
    }),
    purge: () => Promise.resolve(),
  },
  telemetry,
});
let active: Promise<void> | undefined;
let lastTickAt: number | undefined;
const tick = () => {
  if (active) {
    return;
  }
  active = reconcile()
    .then((result) => {
      if (result.completed || result.pending) {
        publisherLogger.info({ event: 'publication_reconciled', ...result });
      }
    })
    .catch(() => {
      publisherLogger.error({ event: 'publication_reconciliation_failed' });
    })
    .finally(() => {
      lastTickAt = Date.now();
      active = undefined;
    });
};
let timer: ReturnType<typeof setInterval> | undefined;
let closing: Promise<void> | undefined;
let health: Awaited<ReturnType<typeof startHealthServer>> | undefined;
const close = () =>
  (closing ??= (async () => {
    clearInterval(timer);
    await health?.close();
    shutdown.abort();
    await active;
    store.close();
    await telemetry.shutdown().catch(() => undefined);
    await Promise.all([operator.$client.end(), apiPool.$client.end()]);
  })());
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => {
    void close();
  });
}

try {
  await requirePublicationVault(operator, Boolean(secrets));
  if (closing) {
    await closing;
  } else if (process.argv.slice(2).length === 1 && process.argv[2] === '--preflight') {
    await close();
  } else if (process.argv.length === 2) {
    // Ready while ticks keep finishing: the tick interval is 30 s, so 120 s is several missed ticks.
    health = await startHealthServer(
      readinessPorts.publisher,
      () => !closing && lastTickAt !== undefined && Date.now() - lastTickAt < 120_000,
    ).catch((error: unknown) => {
      publisherLogger.error({ event: 'publisher_health_listener_failed' });
      throw error;
    });
    tick();
    timer = setInterval(tick, 30000);
  } else {
    throw new InvariantError('Publisher accepts only --preflight or no arguments.');
  }
} catch (error) {
  await close();
  throw error;
}
