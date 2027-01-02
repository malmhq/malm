/**
 * #1010: two homes on one Compose project, driven through the CLI with the real images. Neither
 * may delete what the other installed, whichever started first and whatever its own record says.
 */
import { afterAll, expect, test } from 'vitest';

import { emptyServer, removeProject, twoHomesInstall } from './support/lifecycle.ts';
import { serverLeftovers } from './support/runs.ts';
import { removeScratch } from './support/scratch.ts';
import { tearDown } from './support/stack.ts';

const server = emptyServer();

afterAll(async () => {
  const account = await server;
  await tearDown(account);
  // A failed test can leave the other home's server, which this home may not remove.
  await removeProject(account.project);
  await removeScratch();
});

test('of two homes on one project, neither can delete what the other installed', async () => {
  const account = await server;
  expect(await twoHomesInstall(account)).toStrictEqual({
    atOnce: ['PROJECT_IN_USE', 'ok'],
    loserDown: 'PROJECT_IN_USE',
    winnerKept: true,
    loserUp: 'ok',
    staleDown: 'PROJECT_IN_USE',
    loserKept: true,
    ownDown: 'ok',
  });
  expect(await serverLeftovers(account.project)).toStrictEqual([]);
});
