import { join } from 'node:path';
import { malmHome } from '../home.ts';

export const claudePlanConfigDir = (profile: string) =>
  join(malmHome(), 'agents', 'claude', profile);

export const claudePlanContainerTokenPath = (profile: string) =>
  join(claudePlanConfigDir(profile), 'oauth-token');
