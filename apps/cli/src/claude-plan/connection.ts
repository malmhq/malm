import { join } from 'node:path';
import { malmHome } from '../home.ts';

/** The saved Claude plan login this machine keeps. */
export const claudePlanProfile = 'default';

export const claudePlanConfigDir = (profile: string) =>
  join(malmHome(), 'agents', 'claude', profile);

export const claudePlanContainerTokenPath = (profile: string) =>
  join(claudePlanConfigDir(profile), 'oauth-token');
