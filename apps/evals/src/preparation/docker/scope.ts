import { workerScopeSchema } from '@malm/eval-contracts';
import type { PreparationOptions } from '../prepare.schema.ts';

export const preparationSliceName = (scope: Pick<PreparationOptions['owner'], 'request_id'>) => {
  const id = workerScopeSchema.shape.request_id.parse(scope.request_id);
  return `malmprep${id.replaceAll('-', '')}.slice`;
};

// Node and Docker clients share the parent budget with each preparation container.
export const preparationContainerMemory = (memoryMiB: number) =>
  Math.max(Math.floor(memoryMiB / 2), memoryMiB - 512) * 1024 ** 2;
