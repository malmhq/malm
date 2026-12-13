import { expect, test } from 'vitest';
import { evalSettingsSchema } from './eval-config.schema.ts';
import { sandboxRequirementsFor } from './sandbox-requirements.ts';

test('a public eval needs the key kept out, a prepared image and a bounded lifetime', () => {
  expect(sandboxRequirementsFor({ settings: evalSettingsSchema.parse({}) })).toStrictEqual([
    'model_key_hidden',
    'prepared_image',
    'lifetime_cap',
  ]);
});

test('a sealed eval also needs a sandbox that can close its network', () => {
  expect(
    sandboxRequirementsFor({ settings: evalSettingsSchema.parse({ network: 'sealed' }) }),
  ).toStrictEqual(['model_key_hidden', 'prepared_image', 'lifetime_cap', 'sealed_network']);
});
