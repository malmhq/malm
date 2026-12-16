import { EvaluationError } from '../execution/errors.ts';
import { runtimeErrors } from './errors.ts';
import { readFile } from 'node:fs/promises';
import { errorCode } from '@malm/os-compat';

const readAppArmorProfiles = async () => {
  const enabled = await readFile('/sys/module/apparmor/parameters/enabled', 'utf8').catch(
    (error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') {
        return 'N';
      }
      throw error;
    },
  );
  if (enabled.trim() !== 'Y') {
    return null;
  }
  try {
    return (await readFile('/sys/kernel/security/apparmor/profiles', 'utf8')).split('\n');
  } catch (error) {
    // securityfs is root-only on most Linux hosts. Without it the loaded profile
    // cannot be verified, so a trial keeps the trusted local profile the same way
    // a kernel without AppArmor does, instead of failing before it can start.
    if (['EACCES', 'EPERM', 'ENOENT'].includes(errorCode(error) ?? '')) {
      return null;
    }
    throw error;
  }
};

export const readBuilderSecurityProfile = async () => {
  const profiles = await readAppArmorProfiles();
  if (profiles?.includes('malm-build-v1 (enforce)')) {
    return 'apparmor-v1' as const;
  }
  if (!profiles && process.env['MALM_LOCAL_INTERNAL_BUILDER'] === '1') {
    return 'internal-local-v1' as const;
  }
  throw new EvaluationError(runtimeErrors.buildProfileRequired());
};

export const readTrialSecurityProfile = async () => {
  const profiles = await readAppArmorProfiles();
  if (!profiles) {
    return 'internal-local-v1' as const;
  }
  if (profiles.includes('malm-trial-v1 (enforce)')) {
    return 'apparmor-v1' as const;
  }
  throw new EvaluationError(runtimeErrors.trialProfileRequired());
};
