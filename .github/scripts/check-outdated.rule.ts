// Releases younger than this never count, matching the release-age wait in .github/dependabot.yml.
export const MIN_RELEASE_AGE_DAYS = 3;
// Packages allowed behind their newest eligible version. The target is 10: lower this after a bump.
export const MAX_BEHIND = 45;

export type Behind = { name: string; current: string; newest: string };

const stable = /^\d+\.\d+\.\d+$/;
const parts = (version: string) => version.split('.').map(Number);
const isNewer = (a: string, b: string) => {
  const [x, y] = [parts(a), parts(b)];
  const at = x.findIndex((n, i) => n !== y[i]);
  return at !== -1 && (x[at] ?? 0) > (y[at] ?? 0);
};

/** Newest stable version published at least MIN_RELEASE_AGE_DAYS before `now`, if it beats `current`. */
export const newestEligible = (
  current: string,
  times: Record<string, string>,
  now: Date,
): string | undefined => {
  const cutoff = now.getTime() - MIN_RELEASE_AGE_DAYS * 86_400_000;
  const eligible = Object.entries(times)
    .filter(([version, time]) => stable.test(version) && Date.parse(time) <= cutoff)
    .map(([version]) => version)
    .filter((version) => isNewer(version, current));
  return eligible.sort((a, b) => (isNewer(a, b) ? -1 : 1))[0];
};

export const isOverCap = (count: number, cap = MAX_BEHIND) => count > cap;
