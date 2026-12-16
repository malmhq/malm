import { describe, expect, it } from 'vitest';
import {
  sandboxHeaderProxy,
  sandboxProviderKeyEnv,
  sandboxProviderSchema,
} from './sandboxes.schema.ts';

describe('sandbox provider contract', () => {
  it('accepts slashinfra with its key variable and header proxy', () => {
    expect(sandboxProviderSchema.parse('slashinfra')).toBe('slashinfra');
    expect(sandboxProviderKeyEnv.slashinfra).toBe('SI_API_KEY');
    expect(sandboxHeaderProxy.slashinfra).toBe(true);
  });
});
