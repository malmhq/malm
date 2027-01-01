import type { Transaction } from '../../../../database/connection.ts';
import { readSandboxSelection } from '../../../../sandboxes/service.ts';
import { controllerSandboxRoute } from '../sandbox/selection.ts';

/** Reviews one provider machine runs at once, and the sandbox memory that many need. */
export const reviewMachineSize = { reviews_at_once: 4, memory_mb: 4096 };

/** Reviews of one execution in local Docker at once, each in a container of its own. */
const localReviewBound = 8;

/** The most reviews of one execution that run at once, whatever its concurrency. */
export const reviewBound = async (client: Transaction, orgId: string) =>
  controllerSandboxRoute((await readSandboxSelection(client, orgId)).provider).provider
    ? reviewMachineSize.reviews_at_once
    : localReviewBound;
