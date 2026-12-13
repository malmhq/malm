import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import {
  controllerComputeTokenPath,
  controllerRuntimeInvocationSchema,
} from '@malm/eval-contracts';
import type { ControllerComputePlacement } from '@malm/eval-contracts';
import { computeNamespace } from '../config.schema.ts';
import type { ExecutionControllerConfig } from '../config.schema.ts';
import { readControllerFact, saveControllerFact } from '../state.ts';
import { computeName, observeComputePlacement } from './compute-placement.ts';
import { computeAllocationSchema } from './compute.schema.ts';

type ComputeExecInput = {
  name: string;
  image: string;
  placement: ControllerComputePlacement;
  invocation: object;
};

/** The installed runtime's invocation, bound to the compute token and this placement. */
const installedInvocation = (config: ExecutionControllerConfig, input: ComputeExecInput) => {
  const original = controllerRuntimeInvocationSchema.parse(input.invocation);
  const invocation = controllerRuntimeInvocationSchema.parse({
    ...original,
    assignment: {
      ...original.assignment,
      kubernetes: {
        ...original.assignment.kubernetes,
        kubeconfig: controllerComputeTokenPath,
      },
    },
    compute: input.placement,
  });
  const expected = invocation.compute;
  if (
    !expected ||
    input.name !== computeName(config, invocation.scope, invocation.runtime_group) ||
    expected.artifact_sha256 !== config.CONTROLLER_RUNTIME_SHA256 ||
    invocation.socket_path ||
    invocation.assignment.kubernetes?.namespace !== computeNamespace(config)
  ) {
    throw new Error('Compute exec differs from its installed runtime and namespace.');
  }
  return invocation;
};

/** The saved allocation still matches the invocation and the live cluster placement. */
const verifyAllocation = async (
  config: ExecutionControllerConfig,
  {
    allocation,
    name,
    image,
    expected,
  }: {
    allocation: ReturnType<typeof computeAllocationSchema.parse>;
    name: string;
    image: string;
    expected: ControllerComputePlacement;
  },
) => {
  if (
    allocation.name !== name ||
    allocation.namespace !== computeNamespace(config) ||
    allocation.image !== image ||
    !isDeepStrictEqual(allocation.placement, expected) ||
    !isDeepStrictEqual(
      await observeComputePlacement(config, {
        ...allocation,
        podUid: expected.pod_uid,
        claimUid: expected.claim_uid,
      }),
      allocation,
    )
  ) {
    throw new Error('Compute allocation changed since its original placement.');
  }
};

/** Verify already-owned placement immediately before asking Kubernetes to exec. */
export const prepareComputeExec = async (
  config: ExecutionControllerConfig,
  input: ComputeExecInput,
  signal: AbortSignal,
) => {
  signal.throwIfAborted();
  const namespace = computeNamespace(config);
  const { name } = input;
  const invocation = installedInvocation(config, input);
  const expected = invocation.compute;
  if (!expected) {
    throw new Error('Compute exec differs from its installed runtime and namespace.');
  }
  const journal = join(config.CONTROLLER_STATE_DIRECTORY, 'compute', name);
  const allocation = await readControllerFact(
    join(journal, 'placement.json'),
    computeAllocationSchema,
  );
  await verifyAllocation(config, { allocation, name, image: input.image, expected });
  signal.throwIfAborted();
  // A lost reply never authorizes a second exec on this spool.
  await saveControllerFact(join(journal, 'exec-requested.json'), {
    exec_id: randomUUID(),
    namespace,
    name,
    image: input.image,
    scope: invocation.scope,
    ...(invocation.runtime_group ? { runtime_group: invocation.runtime_group } : {}),
    placement: expected,
  });
  return {
    namespace,
    name,
    allocation,
    invocation,
    greeting: 'ready ' + expected.pod_uid + ' ' + expected.artifact_sha256,
  };
};
