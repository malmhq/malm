export const minimumDockerMemoryBytes = 6 * 1024 ** 3;

/** One origin builder for the record and the next-step text. */
export const serverOrigin = (port: number): string => `http://127.0.0.1:${String(port)}`;
