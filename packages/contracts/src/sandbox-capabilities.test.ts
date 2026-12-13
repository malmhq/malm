import { expect, test } from 'vitest';
import { sandboxProviderNames } from './sandboxes.schema.ts';
import {
  checkSandboxCapabilities,
  sandboxCapabilitiesFor,
  sandboxFindings,
  sandboxRequirementNames,
} from './sandbox-capabilities.ts';
import {
  sandboxCapabilitiesSchema,
  type SandboxCapabilities,
} from './sandbox-capabilities.schema.ts';

const everyTrial = ['model_key_hidden', 'prepared_image', 'lifetime_cap'] as const;

test('every provider this release offers answers with a complete capability record', () => {
  for (const provider of [...sandboxProviderNames, 'docker', 'a-provider-malm-does-not-know']) {
    expect(sandboxCapabilitiesSchema.safeParse(sandboxCapabilitiesFor(provider)).success).toBe(
      true,
    );
  }
});

test('e2b keeps the key out, seals the network, builds images and bounds its lifetime', () => {
  expect(sandboxCapabilitiesFor('e2b')).toStrictEqual({
    model_key_hidden: 'supported',
    network_limits: 'supported',
    image_builds: 'supported',
    lifetime_cap: 'supported',
  });
  expect(sandboxFindings('e2b', sandboxRequirementNames)).toStrictEqual([]);
});

test('docker warns that the model key enters the sandbox and that no lifetime is bounded', () => {
  expect(sandboxFindings('docker', everyTrial)).toStrictEqual([
    {
      level: 'warn',
      code: 'SANDBOX_MODEL_KEY_EXPOSED',
      message:
        'The docker sandbox cannot keep the model key out of the sandbox. Malm delivers the key inside the sandbox instead.',
      hint: 'Run untrusted evaluations on a sandbox that keeps the key out; malm sandboxes list marks the verified ones.',
    },
    {
      level: 'warn',
      code: 'SANDBOX_LIFETIME_UNBOUNDED',
      message:
        'The docker sandbox cannot bound a sandbox’s lifetime. A sandbox left behind by a crash stays until the controller finds and removes it.',
      hint: 'Stop a run you no longer need, so no sandbox outlives it.',
    },
  ]);
});

test('a provider Malm has not checked warns once about every guarantee it cannot back', () => {
  expect(sandboxFindings('modal', everyTrial)).toStrictEqual([
    {
      level: 'warn',
      code: 'SANDBOX_CAPABILITY_UNVERIFIED',
      message:
        'Malm has not verified that the modal sandbox can keep the model key out of the sandbox, build the prepared image, bound a sandbox’s lifetime.',
      hint: 'Run this evaluation on a verified sandbox, or accept that Malm cannot guarantee these on modal; malm sandboxes list marks the verified ones.',
    },
  ]);
});

test('a sealed network is refused, not warned, on a provider Malm has not checked', () => {
  expect(sandboxFindings('modal', ['sealed_network', 'prepared_image'])).toStrictEqual([
    {
      level: 'refuse',
      code: 'SANDBOX_NETWORK_POLICY_UNSUPPORTED',
      message:
        'The modal sandbox cannot keep the trial network closed (settings.network "sealed").',
      hint: 'Set settings.network to "public" and run malm eval setup again, or run this evaluation on a sandbox that can seal the network.',
    },
    {
      level: 'warn',
      code: 'SANDBOX_CAPABILITY_UNVERIFIED',
      message: 'Malm has not verified that the modal sandbox can build the prepared image.',
      hint: 'Run this evaluation on a verified sandbox, or accept that Malm cannot guarantee these on modal; malm sandboxes list marks the verified ones.',
    },
  ]);
});

test('a sandbox that cannot seal the network refuses a sealed eval', () => {
  const openOnly: SandboxCapabilities = {
    model_key_hidden: 'supported',
    network_limits: 'unsupported',
    image_builds: 'supported',
    lifetime_cap: 'supported',
  };
  expect(
    checkSandboxCapabilities({
      provider: 'daytona',
      capabilities: openOnly,
      requirements: ['sealed_network'],
    }),
  ).toStrictEqual([
    {
      level: 'refuse',
      code: 'SANDBOX_NETWORK_POLICY_UNSUPPORTED',
      message:
        'The daytona sandbox cannot keep the trial network closed (settings.network "sealed").',
      hint: 'Set settings.network to "public" and run malm eval setup again, or run this evaluation on a sandbox that can seal the network.',
    },
  ]);
});

test('a sandbox that cannot build the prepared image warns before the run', () => {
  const imageLess: SandboxCapabilities = {
    model_key_hidden: 'supported',
    network_limits: 'supported',
    image_builds: 'unsupported',
    lifetime_cap: 'supported',
  };
  expect(
    checkSandboxCapabilities({
      provider: 'daytona',
      capabilities: imageLess,
      requirements: ['prepared_image'],
    }),
  ).toStrictEqual([
    {
      level: 'warn',
      code: 'SANDBOX_IMAGE_BUILD_UNAVAILABLE',
      message: 'The daytona sandbox cannot build the prepared image.',
      hint: 'Choose a sandbox that builds images; malm sandboxes list marks the verified ones.',
    },
  ]);
});
