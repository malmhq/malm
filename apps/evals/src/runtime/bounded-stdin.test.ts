import { Readable } from 'node:stream';
import { expect, it } from 'vitest';
import { EvaluationError } from '../execution/errors.ts';
import { readBoundedStdin } from './bounded-stdin.ts';

it('refuses oversized stdin with its own code and the caller message', async () => {
  Object.defineProperty(process, 'stdin', {
    value: Readable.from([Buffer.from('abcdef')]),
    configurable: true,
  });
  const read = readBoundedStdin(3, 'Too big.');
  await expect(read).rejects.toBeInstanceOf(EvaluationError);
  await expect(read).rejects.toMatchObject({
    detail: { code: 'EVAL_CHILD_INPUT_OVERSIZED', message: 'Too big.' },
  });
});
