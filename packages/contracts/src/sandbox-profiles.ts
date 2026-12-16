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
export const sandboxProviderNames = [
  'docker',
  'e2b',
  'slashinfra',
  'daytona',
  'modal',
  'runloop',
  'vercel',
  'novita',
  'blaxel',
  'beam',
  'islo',
  'tensorlake',
  'cwsandbox',
  'wandb',
  'langsmith',
  'hf-sandbox',
  'opensandbox',
] as const;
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
  daytona: hosted('daytona', [
    credential(
      'DAYTONA_API_KEY',
      "Your Daytona API key. It needs write:sandboxes and delete:sandboxes to run trials, and read:volumes only for the acceptance suite's volume check.",
      'https://app.daytona.io/dashboard/keys',
    ),
  ]),
  modal: hosted('modal', [
    credential('MODAL_TOKEN_ID', 'Your Modal token ID.', 'https://modal.com/settings/tokens'),
    credential(
      'MODAL_TOKEN_SECRET',
      'Your Modal token secret, shown once when the token is created.',
      'https://modal.com/settings/tokens',
    ),
  ]),
  runloop: hosted('runloop', [
    credential('RUNLOOP_API_KEY', 'Your Runloop API key.', 'https://platform.runloop.ai/settings'),
  ]),
  vercel: hosted('vercel', [
    credential(
      'VERCEL_TOKEN',
      'A Vercel access token; Harbor resolves the team and project from it.',
      'https://vercel.com/account/tokens',
    ),
  ]),
  novita: hosted('novita', [
    credential(
      'NOVITA_API_KEY',
      'Your Novita API key.',
      'https://novita.ai/settings/key-management',
    ),
  ]),
  blaxel: hosted('blaxel', [
    credential('BL_WORKSPACE', 'The name of your Blaxel workspace.', 'https://app.blaxel.ai'),
    credential('BL_API_KEY', 'A Blaxel API key for that workspace.', 'https://app.blaxel.ai'),
  ]),
  beam: hosted('beam', [
    credential(
      'BEAM_TOKEN',
      'Your Beam API token.',
      'https://platform.beam.cloud/settings/api-keys',
    ),
  ]),
  islo: hosted('islo', [
    credential('ISLO_API_KEY', 'An ISLO access key or session JWT.', 'https://islo.dev'),
  ]),
  tensorlake: hosted('tensorlake', [
    credential('TENSORLAKE_API_KEY', 'Your Tensorlake API key.', 'https://cloud.tensorlake.ai'),
  ]),
  cwsandbox: hosted('cwsandbox', [
    credential(
      'CWSANDBOX_API_KEY',
      'Your CoreWeave Sandbox API key.',
      'https://cloud.coreweave.com',
    ),
  ]),
  wandb: hosted('wandb', [
    credential('WANDB_API_KEY', 'Your Weights & Biases API key.', 'https://wandb.ai/authorize'),
  ]),
  langsmith: hosted('langsmith', [
    credential(
      'LANGSMITH_API_KEY',
      'Your LangSmith API key.',
      'https://smith.langchain.com/settings',
    ),
  ]),
  'hf-sandbox': hosted('hf-sandbox', [
    credential(
      'HF_TOKEN',
      'A Hugging Face access token.',
      'https://huggingface.co/settings/tokens',
    ),
  ]),
  opensandbox: hosted('opensandbox', [
    credential(
      'OPENSANDBOX_DOMAIN',
      'The host of your OpenSandbox server; Harbor has no default. Malm collects no API key, so the server must accept an empty one.',
      'Your own OpenSandbox server',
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
/** The providers whose profile satisfies a fact, in table order. */
export const sandboxProvidersWhere = (fact: (profile: SandboxProfile) => boolean) =>
  Object.values(sandboxProfiles)
    .filter(fact)
    .map((profile) => profile.name);
/** Names as prose: `docker, e2b and slashinfra`. */
export const sandboxProviderList = (providers: readonly string[] = sandboxProviderNames) =>
  new Intl.ListFormat('en', { style: 'long', type: 'conjunction' }).format(providers);
