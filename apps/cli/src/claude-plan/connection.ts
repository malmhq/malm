import { join } from 'node:path';
import { malmHome } from '../home.ts';

/** The one token file `eval execute` copies into each plan execution's Secret. */
export const claudePlanProfile = 'default';

export const claudePlanConfigDir = (profile: string) =>
  join(malmHome(), 'agents', 'claude', profile);

export const claudePlanContainerTokenPath = (profile: string) =>
  join(claudePlanConfigDir(profile), 'oauth-token');
