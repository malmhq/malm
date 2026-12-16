import { join } from 'node:path';
import { readFile } from 'node:fs/promises';
import { parseJson, sha256 } from '@malm/contracts';
import {
  controllerReportInvocationSchema,
  controllerReportReplySchema,
} from '@malm/eval-contracts';
import { readBoundedStdin } from '../../runtime/bounded-stdin.ts';
import { atomicFile } from '../../storage/io/atomic-file.ts';
import { renderControllerReport } from '../../results/html/render-controller-report.ts';
import { localRuntimeScope } from './bounded-scope.ts';
import { isCredentialFreeLocal } from './child-profile.ts';
import { renderInteractiveControllerReport } from '../../results/interactive/interactive-report.ts';
import { EvaluationError } from '../errors.ts';
import { childFailures } from './errors.ts';

try {
  if (!isCredentialFreeLocal(Object.keys(process.env))) {
    throw new EvaluationError(
      childFailures.credentialFreeRuntimeRequired(
        'Offline reporting requires its credential-free profile.',
      ),
    );
  }
  const limits = await localRuntimeScope();
  const text = await readBoundedStdin(1024 ** 2, 'Report metadata exceeds its allowance.');
  const input = controllerReportInvocationSchema.parse(parseJson(text));
  const output = await renderControllerReport(input.summary);
  const bytes = Buffer.from(output);
  if (bytes.length > 128 * 1024) {
    throw new EvaluationError(childFailures.parentSummaryOversized);
  }
  const path = join(input.directory, 'report.html');
  await atomicFile(path, output, true);
  if (sha256(await readFile(path)) !== sha256(bytes)) {
    throw new EvaluationError(childFailures.savedSummaryChanged);
  }
  let interactive;
  if (input.interactive) {
    const html = Buffer.from(
      await renderInteractiveControllerReport(input.directory, input.summary),
    );
    interactive = {
      path: 'interactive-report.html',
      bytes: html.length,
      sha256: sha256(html),
    };
    controllerReportReplySchema.shape.interactive.parse(interactive);
    await atomicFile(join(input.directory, interactive.path), html, true);
  }
  process.stdout.write(
    JSON.stringify(
      controllerReportReplySchema.parse({
        path,
        bytes: bytes.length,
        sha256: sha256(bytes),
        ...(interactive ? { interactive } : {}),
        resources: {
          ...limits.bounds,
          memory_peak: await limits.memoryPeak(),
        },
      }),
    ) + '\n',
  );
} catch {
  process.stderr.write(JSON.stringify({ error: 'CONTROLLER_REPORT_FAILED' }) + '\n');
  process.exitCode = 1;
}
