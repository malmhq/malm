import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { parseJson } from '@malm/contracts';
import type { ExecutionControllerConfig } from '../config.schema.ts';
import { controllerChildEnvironment } from '../control.ts';
import { ControllerOperationError } from '../diagnostics.ts';
import {
  providerControlFoundSchema,
  providerControlKillSchema,
} from './provider-control.schema.ts';

/** What the controller may ask a provider about a sandbox by id or by its Malm labels. */
export type ProviderSandboxControl = {
  /** The sandbox matching the id or the labels, exactly as the provider reports it. */
  find: (
    config: ExecutionControllerConfig,
    request: {
      provider: string;
      keyFile?: string;
      labels?: Record<string, string>;
      sandboxId?: string;
    },
  ) => Promise<{ sandbox_id: string; labels: Record<string, string> } | null>;
  /** Kill the sandbox by id and return whether the provider confirmed it. */
  kill: (
    config: ExecutionControllerConfig,
    request: {
      provider: string;
      keyFile?: string;
      sandboxId: string;
      /** The Malm labels the sandbox must still carry; the helper refuses a kill otherwise. */
      labels: Record<string, string>;
    },
  ) => Promise<boolean>;
};

const providerKeyRejected = () =>
  new ControllerOperationError(
    'SANDBOX_PROVIDER_KEY_REJECTED',
    'The sandbox provider rejected the organization’s sandbox key.',
  );

/** A helper exit that names the provider's rejection keeps that stable code. */
const controlFailure = (code: number | string | null, stderr: string) => {
  if (stderr.includes('SANDBOX_PROVIDER_KEY_REJECTED')) {
    return providerKeyRejected();
  }
  return new ControllerOperationError(
    'SANDBOX_PROVIDER_UNREACHABLE',
    'The sandbox provider did not answer ' +
      (code === null ? 'in time' : 'with a usable response') +
      '; retain the sandbox identity and retry.',
  );
};

const runControl = (
  config: ExecutionControllerConfig,
  request: object,
): Promise<ReturnType<typeof parseJson>> =>
  new Promise((resolve, reject) => {
    const child = execFile(
      config.CONTROLLER_PYTHON,
      [
        join(
          config.CONTROLLER_RUNTIME_DIRECTORY,
          'dist/eval-runtime/execution/harbor/harbor-sandbox-control.py',
        ),
      ],
      {
        env: { ...controllerChildEnvironment(config), PYTHONDONTWRITEBYTECODE: '1' },
        maxBuffer: 1024 ** 2,
        timeout: 30000,
      },
      (error, stdout, stderr) => {
        if (error) {
          reject(controlFailure(error.killed ? null : (error.code ?? null), stderr));
          return;
        }
        try {
          resolve(parseJson(stdout));
        } catch (cause) {
          reject(
            new ControllerOperationError(
              'SANDBOX_PROVIDER_UNREACHABLE',
              'The sandbox provider returned an unreadable answer; retain the sandbox identity and retry.',
              { cause },
            ),
          );
        }
      },
    );
    child.stdin?.on('error', reject);
    child.stdin?.end(JSON.stringify(request));
  });

/** The controller's provider calls run through the sealed helper beside its runtime. */
export const providerControl: ProviderSandboxControl = {
  find: async (config, request) => {
    const parsed = providerControlFoundSchema.safeParse(
      await runControl(config, {
        action: 'find',
        provider: request.provider,
        key_file: request.keyFile,
        ...(request.sandboxId ? { sandbox_id: request.sandboxId } : {}),
        ...(request.labels ? { labels: request.labels } : {}),
      }),
    );
    if (!parsed.success) {
      throw controlFailure(0, '');
    }
    return parsed.data.found
      ? { sandbox_id: parsed.data.sandbox_id, labels: parsed.data.labels }
      : null;
  },
  kill: async (config, request) => {
    const parsed = providerControlKillSchema.safeParse(
      await runControl(config, {
        action: 'kill',
        provider: request.provider,
        key_file: request.keyFile,
        sandbox_id: request.sandboxId,
        labels: request.labels,
      }),
    );
    if (!parsed.success) {
      throw controlFailure(0, '');
    }
    return parsed.data.stopped;
  },
};
