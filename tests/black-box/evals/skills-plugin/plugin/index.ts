import { fileURLToPath } from 'node:url';

// OpenCode finds a plugin's Skills only when the plugin adds their folder.
type Config = { skills?: { paths?: string[] } };

export const CanaryPhrase = () => ({
  config: (config: Config) => {
    config.skills ??= {};
    config.skills.paths = [
      ...(config.skills.paths ?? []),
      fileURLToPath(new URL('skills', import.meta.url)),
    ];
  },
});
