/**
 * npm flags that pin the registry and ignore host npmrc. User and global config paths must
 * differ, or npm exits with "double-loading config".
 */
export const npmIsolationFlags = (pkg: string): string[] => {
  const scope = pkg.startsWith('@') ? pkg.slice(0, pkg.indexOf('/')) : undefined;
  return [
    '--registry=https://registry.npmjs.org',
    '--userconfig=/dev/null',
    '--globalconfig=/nonexistent',
    ...(scope ? [`--${scope}:registry=https://registry.npmjs.org`] : []),
  ];
};
