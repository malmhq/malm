// The drawing thread: the library blocks its thread for seconds.
import { parentPort, workerData } from 'node:worker_threads';
import { renderReport } from './report.tsx';
import { reportInputSchema } from './worker.schema.ts';

const bytes = await renderReport(reportInputSchema.parse(workerData));
parentPort?.postMessage(bytes);
