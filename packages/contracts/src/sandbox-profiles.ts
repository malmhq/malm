/** Harbor's own local Docker environment: the default sandbox. */
export const dockerSandboxProvider = 'docker';

/** One variable a sandbox provider needs, and how a user supplies it. */
export type SandboxCredential = {
  /** The environment variable the provider's SDK reads. */
  name: string;
  description: string;
  /** Where the user creates it. */
  createAt: string;
  /**
   * The shape of a valid value. No two providers' shapes may overlap: a secret does not record
   * its provider, so this keeps one provider's key from being sent to another.
   */
  shape: RegExp | null;
};

/** What Malm knows about one sandbox provider. Data only: the one place a provider is described. */
export type SandboxProfile = {
  name: string;
  /** The Harbor environment name the job config selects. */
  environment: string;
  credentials: readonly SandboxCredential[];
  options: {
    /** The longest secret name the provider's proxy rule accepts. */
    secretNameMax: number;
  };
  /** The provider's proxy can add the model key, so an API key stays outside the sandbox. */
  keepsKeyOut: boolean;
  /** The provider lets Malm cap a sandbox's lifetime. */
  capsLifetime: boolean;
  /** Malm can find and delete a leftover sandbox. */
  canFindAndDelete: boolean;
  /** Runs on the server's own machine and takes no secret. */
  local: boolean;
  /** The Malm version this provider was last run live on, or null. */
  runLive: string | null;
};

/** SlashInfra documents `si_key_<client id>.<secret>`; its older keys start with `si_` alone. */
const slashinfraKeyShape = /^si_[^.]+\..+$/su;

/** The provider names, declared once; the table below must have exactly these entries. */
export const sandboxProviderNames = ['docker', 'e2b', 'slashinfra'] as const;
export type SandboxProvider = (typeof sandboxProviderNames)[number];

/** Adding a provider is one name above and one entry here. */
export const sandboxProfiles = {
  docker: {
    name: 'docker',
    environment: 'docker',
    credentials: [],
    options: { secretNameMax: 64 },
    keepsKeyOut: false,
    capsLifetime: false,
    canFindAndDelete: false,
    local: true,
    runLive: '0.4.4',
  },
  e2b: {
    name: 'e2b',
    environment: 'e2b',
    credentials: [
      {
        name: 'E2B_API_KEY',
        description: 'Your E2B API key.',
        createAt: 'https://e2b.dev/dashboard',
        // E2B publishes no key format, so only a SlashInfra key is refused.
        shape: new RegExp(`^(?!${slashinfraKeyShape.source}).`, 'su'),
      },
    ],
    options: { secretNameMax: 64 },
    keepsKeyOut: true,
    capsLifetime: true,
    canFindAndDelete: true,
    local: false,
    runLive: '0.4.4',
  },
  slashinfra: {
    name: 'slashinfra',
    environment: 'slashinfra',
    credentials: [
      {
        name: 'SI_API_KEY',
        description: 'Your SlashInfra API key.',
        createAt: 'https://slashinfra.com',
        shape: slashinfraKeyShape,
      },
    ],
    options: { secretNameMax: 32 },
    keepsKeyOut: true,
    capsLifetime: true,
    canFindAndDelete: true,
    local: false,
    runLive: '0.4.4',
  },
} as const satisfies Record<SandboxProvider, SandboxProfile>;

export const isSandboxProvider = (value: string): value is SandboxProvider =>
  Object.hasOwn(sandboxProfiles, value);
export const sandboxProfile = (provider: SandboxProvider): SandboxProfile =>
  sandboxProfiles[provider];
/** Whether a sandbox runs on the server's own machine; an unknown name is not local. */
export const isLocalSandbox = (provider: string): boolean =>
  isSandboxProvider(provider) && sandboxProfiles[provider].local;
/** The providers whose profile satisfies a fact, in table order. */
export const sandboxProvidersWhere = (fact: (profile: SandboxProfile) => boolean) =>
  Object.values(sandboxProfiles)
    .filter(fact)
    .map((profile) => profile.name);
/** Names as prose: `docker, e2b and slashinfra`. */
export const sandboxProviderList = (providers: readonly string[] = sandboxProviderNames) =>
  new Intl.ListFormat('en', { style: 'long', type: 'conjunction' }).format(providers);
