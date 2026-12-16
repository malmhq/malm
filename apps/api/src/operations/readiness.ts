import { createHttpClient } from '@malm/http-client';
import { readinessModeSchema, readinessPorts } from './operations.schema.ts';

export const checkReadiness = async (mode: keyof typeof readinessPorts = 'api') => {
  const response = await createHttpClient(`http://127.0.0.1:${String(readinessPorts[mode])}`)(
    '/health/ready',
    {
      timeoutMs: 4000,
    },
  );
  response.body.destroy();
  return response.status >= 200 && response.status < 300;
};

if (import.meta.main) {
  try {
    process.exitCode = (await checkReadiness(readinessModeSchema.parse(process.argv[2]))) ? 0 : 1;
  } catch {
    process.exitCode = 1;
  }
}
