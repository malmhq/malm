import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import { ApiError } from '@malm/contracts';
import { errorCode } from '@malm/os-compat';
import type { ReportInput } from '../report-data.ts';

/** What one drawing may use. A 51-trial run fits in a quarter of the memory. */
export const drawingLimits = { timeoutMs: 30_000, memoryMb: 256 };
/** Drawings that may wait while one runs. */
const queueLimit = 4;

/** Source runs (tsx, tests) load the TypeScript worker; the bundle has it as its own entry. */
const startWorker = (input: ReportInput) => {
  // Without it a huge run grows the heap until the whole API is killed.
  const resourceLimits = { maxOldGenerationSizeMb: drawingLimits.memoryMb };
  return import.meta.url.endsWith('.ts')
    ? new Worker(new URL('../worker.ts', import.meta.url), {
        workerData: input,
        resourceLimits,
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
        resourceLimits,
        // Not the server's own flags: they would start its telemetry a second time.
        execArgv: [],
      });
};

const tooLarge = () =>
  new ApiError({
    status: 422,
    code: 'PDF_TIMEOUT',
    message: 'This run is too large for a PDF. Download the JSON instead.',
    hint: 'Request the results with ?format=json.',
  });

const run = (input: ReportInput, signal: AbortSignal) =>
  new Promise<Buffer>((resolve, reject) => {
    signal.throwIfAborted();
    const worker = startWorker(input);
    const stop = (error: unknown) => {
      finish();
      reject(error instanceof Error ? error : new Error('PDF drawing stopped.', { cause: error }));
    };
    const timer = setTimeout(() => {
      stop(tooLarge());
    }, drawingLimits.timeoutMs);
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
    worker.once('error', (error) => {
      stop(errorCode(error) === 'ERR_WORKER_OUT_OF_MEMORY' ? tooLarge() : error);
    });
    worker.once('exit', (code) => {
      stop(new Error(`PDF drawing exited with code ${String(code)}.`));
    });
  });

let waiting = 0;
let last: Promise<unknown> = Promise.resolve();

/** One drawing at a time; a full queue is refused at once. */
export const drawReport = async (input: ReportInput, signal: AbortSignal) => {
  if (waiting > queueLimit) {
    throw new ApiError({
      status: 503,
      code: 'PDF_BUSY',
      message: 'Too many PDFs are being drawn.',
      hint: 'Try the download again in a moment.',
    });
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
