import { expect, test } from 'vitest';
import { controllerConfig } from '../config.fixture.ts';
import {
  STDERR_CUT_MARKER,
  STDERR_TAIL_LIMIT,
  attachChildFraming,
  spawnProcessStream,
  waitForChildStream,
} from './child-stream.ts';

const run = async (script: string, pod: boolean) => {
  const controller = new AbortController();
  const stream = spawnProcessStream(
    controllerConfig(),
    { file: process.execPath, args: ['-e', script] },
    { ready: false, signal: controller.signal },
  );
  attachChildFraming(stream, {
    pod,
    local: true,
    singleShot: true,
    greeting: undefined,
    invocation: {},
    dispatch: undefined,
    observe: undefined,
    signal: controller.signal,
  });
  const outcome = await waitForChildStream(stream).then(
    (code) => ({ code }),
    (error: unknown) => ({ error: error instanceof Error ? error.message : 'not an Error' }),
  );
  return { stream, outcome };
};

const stderrScript = (lines: number, text: string) =>
  `for (let i = 0; i < ${String(lines)}; i++) process.stderr.write('line-' + i + ' ${text}\\n'); process.stderr.write('last-line\\n');`;

test('stderr beyond the limit keeps only the tail, cut on a line boundary, with a marker', async () => {
  // Four-byte characters so chunk edges can land inside one; the decoder must keep them whole.
  const { stream, outcome } = await run(stderrScript(40_000, '😀😀😀😀😀😀😀😀'), true);
  expect(outcome).toStrictEqual({ code: 0 });
  expect(stream.stderr.length).toBeLessThanOrEqual(STDERR_TAIL_LIMIT);
  expect(stream.stderr.startsWith(STDERR_CUT_MARKER + 'line-')).toBe(true);
  expect(stream.stderr.endsWith(' 😀😀😀😀😀😀😀😀\nlast-line\n')).toBe(true);
  expect(stream.stderr).not.toContain('\uFFFD');
});

test('stderr under the limit is kept unchanged', async () => {
  const { stream, outcome } = await run(stderrScript(3, 'x'), true);
  expect(outcome).toStrictEqual({ code: 0 });
  expect(stream.stderr).toBe('line-0 x\nline-1 x\nline-2 x\nlast-line\n');
});

test('a framed line beyond its limit fails the child with the limit named', async () => {
  const { stream, outcome } = await run(
    "const big = 'a'.repeat(200 * 1024); for (let i = 0; i < 20; i++) process.stdout.write(big);",
    false,
  );
  expect(outcome).toStrictEqual({
    error: 'Child output line exceeded 131072 characters.',
  });
  expect(stream.stopping).toBe(true);
});

test('pod stdout beyond its limit fails the child instead of returning a cut reply', async () => {
  // Lines that do not end on a chunk boundary, with output still arriving after the overflow.
  const { stream, outcome } = await run(
    "const line = 'a'.repeat(1_000_000) + '\\n'; for (let i = 0; i < 10; i++) process.stdout.write(line);",
    true,
  );
  expect(outcome).toStrictEqual({
    error: 'Child output exceeded 8388608 characters.',
  });
  expect(stream.stdout.length).toBeLessThanOrEqual(8 * 1024 * 1024);
});

test('a line cut out of stderr drops the rest of that line, so the kept text starts on a line boundary', async () => {
  const { stream, outcome } = await run(
    "process.stderr.write('x'.repeat(2 * 1024 * 1024)); process.stderr.write('\\nlast\\n');",
    true,
  );
  expect(outcome).toStrictEqual({ code: 0 });
  expect(stream.stderr).toBe(STDERR_CUT_MARKER + 'last\n');
});

test('after a line-limit failure the child is still drained, so one that ignores SIGTERM can finish', async () => {
  const { outcome } = await run(
    "process.on('SIGTERM', () => {}); process.stdout.write('a'.repeat(200 * 1024)); const chunk = 'b'.repeat(1024 * 1024); for (let i = 0; i < 6; i++) process.stdout.write(chunk);",
    false,
  );
  expect(outcome).toStrictEqual({ error: 'Child output line exceeded 131072 characters.' });
}, 15_000);
