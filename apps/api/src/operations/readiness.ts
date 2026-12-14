import { createHttpClient } from '@malm/http-client';
import { readinessModeSchema } from './operations.schema.ts';

export const checkReadiness = async () => {
  const response = await createHttpClient('http://127.0.0.1:3101')('/health/ready', {
    timeoutMs: 4000,
  });
  response.body.destroy();
  return response.status >= 200 && response.status < 300;
};

if (import.meta.main) {
  try {
    readinessModeSchema.parse(process.argv[2]);
    process.exitCode = (await checkReadiness()) ? 0 : 1;
  } catch {
    process.exitCode = 1;
  }
}
