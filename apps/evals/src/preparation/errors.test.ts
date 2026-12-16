import { describe, expect, it } from 'vitest';
import { preparationErrors } from './errors.ts';
import { sourceErrors } from './source-errors.ts';

describe('preparation errors', () => {
  it('reports a coded readiness failure with a hint', () => {
    expect(preparationErrors.cliNeedsSource()).toStrictEqual({
      code: 'EVAL_PREPARE_CLI_SOURCE_REQUIRED',
      stage: 'readiness',
      message: 'A CLI evaluation requires a source or setup commands to install it.',
      hint: 'Add a source or setup commands to eval.json, then retry setup.',
    });
  });

  it('keeps dynamic details in the message', () => {
    expect(sourceErrors.downloadHttpStatus(404)).toMatchObject({
      code: 'EVAL_PREPARE_DOWNLOAD_HTTP_STATUS',
      message:
        'Executable download returned HTTP 404. Check the public release URL and retry setup.',
    });
  });
});
