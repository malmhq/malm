import { expect, test } from 'vitest';
import { v4 as uuid } from 'uuid';
import { secretMetadataSchema } from '@malm/contracts';
import { config as fixtureConfig } from '../../apps/evals/src/execution/rerun.fixture.ts';
import { hostedEvalConfigSchema } from '@malm/eval-contracts';

import { dbUrl } from '../support/disposable-postgres.fixture.ts';
import {
  useSecretSuite,
  orgA,
  orgB,
  destinations,
  auth,
  token,
  headers,
  fixture,
} from './secret-suite.fixture.ts';

useSecretSuite();

test.skipIf(!dbUrl)(
  'eval create pins only trial secrets and never resolves another organization',
  async () => {
    const { servers } = fixture();
    const save = async (org: string, name: string, use: string) => {
      const created = await servers.publicApi.inject({
        method: 'POST',
        url: `/v1/orgs/${org}/secrets`,
        headers: { authorization: `Bearer malm_synthetic-${org === orgA ? 'a' : 'b'}` },
        payload: {
          id: uuid(),
          name,
          use,
          auth,
          destinations: use === 'trial' ? destinations : [],
          value: token,
        },
      });
      expect(created.statusCode).toBe(201);
      return secretMetadataSchema.parse(created.json());
    };
    const createEval = (pinned: { id: string; name: string }) => {
      const config = hostedEvalConfigSchema.parse({
        ...fixtureConfig,
        name: 'Use check',
        evaluation_id: uuid(),
        source: { kind: 'npm', package: '@example/cli', version: '4.0.0' },
        interface: { kind: 'cli', command: 'example' },
        env: {
          ...fixtureConfig.env,
          EXAMPLE_TOKEN: {
            id: pinned.id,
            secret: pinned.name,
            revision: 1,
          },
        },
      });
      return servers.publicApi.inject({
        method: 'POST',
        url: `/v1/orgs/${orgA}/evaluations`,
        headers,
        payload: { config },
      });
    };
    for (const use of ['model', 'sandbox']) {
      const refused = await createEval(await save(orgA, `use-${use}`, use));
      expect(refused.statusCode).toBe(409);
      expect(refused.json()).toMatchObject({
        error: {
          code: 'SECRET_USE_NOT_ALLOWED',
          message: `Secret use-${use} has use ${use}. eval.json may reference only trial secrets.`,
          hint: 'Add a trial secret with malm secrets connect <new-name>, reference it in eval.json, then rerun eval setup.',
        },
      });
    }
    expect((await createEval(await save(orgA, 'use-trial', 'trial'))).statusCode).toBe(201);
    const foreign = await createEval(await save(orgB, 'use-trial', 'trial'));
    expect(foreign.statusCode).toBe(404);
    expect(foreign.json()).toMatchObject({ error: { code: 'SECRET_NOT_FOUND' } });
  },
);
