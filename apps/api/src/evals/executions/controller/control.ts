import { serverProjectVariable } from '@malm/contracts';
/**
 * The fixed environment a controller child receives. Provider helpers run from
 * this environment; no database or storage credentials enter a child.
 */
export const controllerChildEnvironment = (
  _config: unknown,
  env: NodeJS.ProcessEnv = process.env,
) => {
  const child: NodeJS.ProcessEnv = { PATH: '/usr/local/bin:/usr/bin:/bin', HOME: '/root' };
  for (const name of ['PYTHONDONTWRITEBYTECODE', serverProjectVariable]) {
    const value = env[name];
    if (value) {
      child[name] = value;
    }
  }
  return child;
};
