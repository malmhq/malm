import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import { ApiError } from '@malm/contracts';
import type { ReportInput } from '../report-data.ts';

const timeoutMs = 30_000;
/** Drawings that may wait while one runs. */
const queueLimit = 4;

/** Source runs (tsx, tests) load the TypeScript worker; the bundle has it as its own entry. */
const startWorker = (input: ReportInput) =>
  import.meta.url.endsWith('.ts')
    ? new Worker(new URL('../worker.ts', import.meta.url), {
        workerData: input,
        execArgv: ['--import', 'tsx'],
        // tsx reads the JSX setting from the current folder's tsconfig, which tests do not have.
        env: {
          ...process.env,
          TSX_TSCONFIG_PATH: fileURLToPath(
            new URL('../../../../../tsconfig.json', import.meta.url),
          ),
        },
      })
    : new Worker(new URL('evals/results/pdf/worker.js', import.meta.url), {
        workerData: input,
        // Not the server's own flags: they would start its telemetry a second time.
        execArgv: [],
      });

const unavailable = (code: 'PDF_BUSY' | 'PDF_TIMEOUT', message: string) =>
  new ApiError({ status: 503, code, message, hint: 'Try the download again in a moment.' });

const run = (input: ReportInput, signal: AbortSignal) =>
  new Promise<Buffer>((resolve, reject) => {
    signal.throwIfAborted();
    const worker = startWorker(input);
    const stop = (error: unknown) => {
      finish();
      reject(error instanceof Error ? error : new Error('PDF drawing stopped.', { cause: error }));
    };
    const timer = setTimeout(() => {
      stop(unavailable('PDF_TIMEOUT', 'The PDF took too long to draw.'));
    }, timeoutMs);
    const aborted = () => {
      stop(signal.reason);
    };
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', aborted);
      void worker.terminate();
    };
    signal.addEventListener('abort', aborted);
    worker.once('message', (bytes: Uint8Array) => {
      finish();
      resolve(Buffer.from(bytes));
    });
    worker.once('error', stop);
    worker.once('exit', (code) => {
      stop(new Error(`PDF drawing exited with code ${String(code)}.`));
    });
  });

let waiting = 0;
let last: Promise<unknown> = Promise.resolve();

/** One drawing at a time; a full queue is refused at once. */
export const drawReport = async (input: ReportInput, signal: AbortSignal) => {
  if (waiting > queueLimit) {
    throw unavailable('PDF_BUSY', 'Too many PDFs are being drawn.');
  }
  waiting += 1;
  const turn = last.then(() => run(input, signal));
  last = turn.catch(() => undefined);
  try {
    return await turn;
  } finally {
    waiting -= 1;
  }
};
