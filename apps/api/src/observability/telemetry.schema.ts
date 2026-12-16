import { z } from 'zod';

/** The global tracer provider is a proxy; `getDelegate` returns the SDK provider once the loader registered one. */
export const proxyProviderSchema = z.custom<{ getDelegate(): unknown }>(
  (value) => typeof value === 'object' && value !== null && 'getDelegate' in value,
);

/** An SDK provider that can flush and stop; the no-op provider has neither. */
export const sdkProviderSchema = z.custom<{
  forceFlush(): Promise<void>;
  shutdown(): Promise<void>;
}>(
  (value) =>
    typeof value === 'object' && value !== null && 'forceFlush' in value && 'shutdown' in value,
);
