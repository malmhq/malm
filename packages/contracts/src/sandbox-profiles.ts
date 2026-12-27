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
   * The documented shape of a valid value, or null when the provider publishes none. A secret
   * does not record its provider, so a null credential refuses only values another provider's
   * shape claims; put a provider's documented key prefix here.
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
  /** A trial can run Docker inside this provider's sandbox (eval.json `environment.docker`). */
  runsDocker: boolean;
  /** The provider lets Malm cap a sandbox's lifetime. */
  capsLifetime: boolean;
  /** Malm can find and delete a leftover sandbox. */
  canFindAndDelete: boolean;
  /** Runs on the server's own machine and takes no secret. */
  local: boolean;
  /** The Malm version this provider was last run live on, or null. */
  runLive: string | null;
};

/** SlashInfra documents `si_key_<client id>.<secret>`; its SDK refuses an older key, which has no dot. */
const slashinfraKeyShape = /^si_[^.]+\..+$/su;

/** The provider names, declared once; the table below must have exactly these entries. */
export const sandboxProviderNames = ['docker', 'e2b', 'slashinfra', 'modal'] as const;
export type SandboxProvider = (typeof sandboxProviderNames)[number];

/**
 * A hosted provider on Harbor's generic driver: Malm applies neither a lifetime cap nor labels
 * through it and has no proxy or find-and-delete, so every fact is false. Not run live.
 */
const hosted = (name: string, credentials: readonly SandboxCredential[]): SandboxProfile => ({
  name,
  environment: name,
  credentials,
  options: { secretNameMax: 64 },
  keepsKeyOut: false,
  runsDocker: false,
  capsLifetime: false,
  canFindAndDelete: false,
  local: false,
  runLive: null,
});

/** A credential whose provider publishes no value format. */
const credential = (name: string, description: string, createAt: string): SandboxCredential => ({
  name,
  description,
  createAt,
  shape: null,
});

/** Adding a provider is one name above and one entry here. */
export const sandboxProfiles = {
  docker: {
    name: 'docker',
    environment: 'docker',
    credentials: [],
    options: { secretNameMax: 64 },
    keepsKeyOut: false,
    runsDocker: false,
    capsLifetime: false,
    canFindAndDelete: true,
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
        shape: null,
      },
    ],
    options: { secretNameMax: 64 },
    keepsKeyOut: true,
    runsDocker: true,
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
    runsDocker: true,
    capsLifetime: true,
    canFindAndDelete: true,
    local: false,
    runLive: '0.4.4',
  },
  modal: hosted('modal', [
    credential('MODAL_TOKEN_ID', 'Your Modal token ID.', 'https://modal.com/settings/tokens'),
    credential(
      'MODAL_TOKEN_SECRET',
      'Your Modal token secret, shown once when the token is created.',
      'https://modal.com/settings/tokens',
    ),
  ]),
} as const satisfies Record<SandboxProvider, SandboxProfile>;

export const isSandboxProvider = (value: string): value is SandboxProvider =>
  Object.hasOwn(sandboxProfiles, value);
export const sandboxProfile = (provider: SandboxProvider): SandboxProfile =>
  sandboxProfiles[provider];
/** Whether a sandbox runs on the server's own machine; an unknown name is not local. */
export const isLocalSandbox = (provider: string): boolean =>
  isSandboxProvider(provider) && sandboxProfiles[provider].local;
/**
 * Whether `value` may be sent to `provider` as `credential`. A credential with no documented
 * shape still refuses a value another provider's shape claims.
 */
export const credentialAcceptsValue = (
  provider: string,
  credential: SandboxCredential,
  value: string,
): boolean =>
  credential.shape
    ? credential.shape.test(value)
    : !Object.values(sandboxProfiles)
        .filter((profile) => profile.name !== provider)
        .flatMap((profile) => profile.credentials)
        .some((other) => other.shape?.test(value));
/**
 * Why `value` cannot be this provider's `credential`, naming the variable and its expected shape,
 * never the value; `undefined` when it is acceptable. Both `sandboxes use` and the controller ask.
 */
export const credentialProblem = (
  provider: string,
  credential: SandboxCredential,
  value: string | undefined,
): string | undefined => {
  const trimmed = value?.trim();
  if (!trimmed) {
    return `${credential.name} is blank`;
  }
  if (credentialAcceptsValue(provider, credential, trimmed)) {
    return undefined;
  }
  return credential.shape
    ? `${credential.name} must match ${credential.shape.source}`
    : `${credential.name} holds a key that belongs to another provider`;
};
/** The providers whose profile satisfies a fact, in table order. */
export const sandboxProvidersWhere = (fact: (profile: SandboxProfile) => boolean) =>
  Object.values(sandboxProfiles)
    .filter(fact)
    .map((profile) => profile.name);
/** Names as prose: `docker, e2b and slashinfra`. */
export const sandboxProviderList = (providers: readonly string[] = sandboxProviderNames) =>
  new Intl.ListFormat('en', { style: 'long', type: 'conjunction' }).format(providers);

/** Names the Malm server a run's containers and networks belong to, so its `down` removes no other's. */
export const serverLabel = 'com.malm.server';

/** The Compose controller hands its own project to its children in this variable. */
export const serverProjectVariable = 'MALM_SERVER_PROJECT';

export const serverContainerLabels = (
  env: Record<string, string | undefined>,
): Record<string, string> => {
  const project = env[serverProjectVariable];
  return project ? { [serverLabel]: project } : {};
};
