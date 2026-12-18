import { join } from 'node:path';
import { mkdir, readFile } from 'node:fs/promises';
import { parseJson, sha256 } from '@malm/contracts';
import {
  controllerReportInvocationSchema,
  controllerReportReplySchema,
  controllerResultsFileSchema,
  controllerTraceFileSchema,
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
  let results;
  let traces;
  if (input.interactive) {
    const rendered = await renderInteractiveControllerReport(input.directory, input.summary);
    const html = Buffer.from(rendered.html);
    interactive = {
      path: 'interactive-report.html',
      bytes: html.length,
      sha256: sha256(html),
    };
    controllerReportReplySchema.shape.interactive.parse(interactive);
    await atomicFile(join(input.directory, interactive.path), html, true);
    const saveJson = async (path: string, value: unknown) => {
      const json = Buffer.from(`${JSON.stringify(value, null, 2)}\n`);
      await atomicFile(join(input.directory, path), json, true);
      return { path, bytes: json.length, sha256: sha256(json) };
    };
    results = controllerResultsFileSchema.parse(await saveJson('results.json', rendered.results));
    await mkdir(join(input.directory, 'traces'), { recursive: true, mode: 0o700 });
    traces = await Promise.all(
      rendered.traces.map(async ({ path, trace }) =>
        controllerTraceFileSchema.parse(await saveJson(path, trace)),
      ),
    );
  }
  process.stdout.write(
    JSON.stringify(
      controllerReportReplySchema.parse({
        path,
        bytes: bytes.length,
        sha256: sha256(bytes),
        ...(interactive ? { interactive, results, traces } : {}),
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
