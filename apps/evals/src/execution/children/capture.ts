import { parseJson } from '@malm/contracts';
import {
  controllerCaptureInvocationSchema,
  controllerCaptureResultSchema,
} from '@malm/eval-contracts';
import { readBoundedStdin } from '../../runtime/bounded-stdin.ts';
import { collectTrialCheckpoint } from '../../supervision/capture/collect.ts';

/** A provider capture reads the spool its sealed release names, on the controller's own disk. */
const text = await readBoundedStdin(2 * 1024 ** 2, 'Capture invocation exceeds its allowance.');
const invocation = controllerCaptureInvocationSchema.parse(parseJson(text));
// A thrown error would print its source line first and bury the reason.
const captured = await collectTrialCheckpoint(invocation.collection).catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
});
const result = controllerCaptureResultSchema.parse({
  protocol: 'controller_capture_v1',
  directory: captured.directory,
  manifest: captured.manifest,
  sha256: captured.sha256,
});
process.stdout.write(JSON.stringify(result) + '\n');
