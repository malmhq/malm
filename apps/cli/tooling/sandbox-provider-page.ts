import { sandboxProfile, type SandboxProfile, type SandboxProvider } from '@malm/contracts';
import { setupCommands } from '../src/api-client/sandboxes/commands.ts';
import { sandboxFactWarnings } from '../src/api-client/sandboxes/fact-warnings.ts';
import { code, mdxText } from './reference-text.ts';

const table = (header: readonly string[], rows: readonly (readonly string[])[]): string[] => [
  `| ${header.join(' | ')} |`,
  `| ${header.map(() => '---').join(' | ')} |`,
  ...rows.map((row) => `| ${row.join(' | ')} |`),
];

/** A credential's documented shape in words; the regular expression is not for readers. */
const shapeWords = (variable: string): string => {
  const words: Record<string, string> = {
    SI_API_KEY:
      'Starts with `si_`, then the client ID, a dot and the secret. Older keys start with `si_` alone.',
  };
  const text = words[variable];
  if (text === undefined) {
    throw new Error(`Add the shape of ${variable} in words.`);
  }
  return text;
};

/** The commands, split by who runs them. */
const commandsSection = (profile: SandboxProfile, commands: readonly string[]): string[] => {
  const userCommands = commands.slice(0, -1);
  const [useCommand] = commands.slice(-1);
  return [
    '## Commands',
    '',
    'You run the commands that handle keys, in your own terminal. Your coding agent runs the rest.',
    '',
    '```bash',
    '# You: the model key. Use openai and OPENAI_API_KEY for Codex.',
    'export ANTHROPIC_API_KEY=...',
    'malm secrets add anthropic --use model --from-env ANTHROPIC_API_KEY',
    ...(userCommands.length === 0
      ? []
      : [
          '',
          `# You: the ${profile.name} variables. The secret name is any name you choose; ${code(profile.name)} is an example.`,
          ...profile.credentials.map((credential) => `export ${credential.name}=...`),
          ...userCommands,
        ]),
    '',
    '# Agent: select the sandbox, confirm it and preview the run',
    useCommand ?? '',
    'malm sandboxes list',
    'malm eval execute --evaluation EVAL_ID --dry-run',
    '',
    '# Agent: after you approve the cost',
    'malm eval execute --evaluation EVAL_ID --receipt receipt.json',
    '```',
    '',
    `\`malm sandboxes list\` must show ${code(profile.name)} as selected. The model-key guide is [Model keys](/guides/local-server#model-keys); \`--receipt\` is explained in [Run an eval](/guides/run-an-eval). If the run uses a plan login (Claude, ChatGPT or OpenCode Go), \`--dry-run\` warns that the agent can read that login in the sandbox, and advises running code you do not trust on an API key.`,
    '',
    ...(profile.credentials.length > 1
      ? [
          `The secret holds every variable as one JSON object, so ${code('jq')} reads them from your environment.`,
          '',
        ]
      : []),
  ];
};

/** The no-warning case, stated from the same facts `sandboxFactWarnings` reads. */
const keptOutWarning = (profile: SandboxProfile): string[] => [
  `The provider itself adds no warning, so the plan login (Claude, ChatGPT or OpenCode Go) warning is the only one a dry run can print. Malm keeps the model key out of the sandbox${profile.capsLifetime ? ', caps a sandbox lifetime' : ''}${profile.canFindAndDelete ? ' and can find and delete a leftover sandbox' : ''}.`,
  '',
  'Malm copies your model key into the provider’s own secret store before the first run. A provider caps a project’s secrets, and a full project fails the run with `SANDBOX_PROVIDER_SECRET_LIMIT`: delete unused `malm-model-*` secrets there.',
];

const dockerWarning = [
  '',
  'Local Docker is for code you trust. The trial runs on this machine’s Docker daemon with your home directory bind-mounted into the virtual machine on macOS, root-level host access on Linux, and an open network. See [Local Docker](/reference/sandboxes#local-docker) for the full warning.',
];

const warningsSection = (profile: SandboxProfile, warnings: readonly string[]): string[] => [
  '## What Malm warns about',
  '',
  ...(profile.local ? [] : ['Setup, reviews and analysis run on this provider too.', '']),
  ...(warnings.length === 0
    ? keptOutWarning(profile)
    : warnings.map((warning) => `- ${mdxText(warning)}`)),
  ...(profile.local ? dockerWarning : []),
  '',
];

const notTestedLive = `Not run live: this provider has not been tested with a real account, so it may fail. If the provider rejects your key, run \`malm secrets replace <name>\` with a working key. Report any other failure at https://github.com/malmhq/malm/issues.`;

const limitsSection = (profile: SandboxProfile): string[] => [
  '## Limits',
  '',
  ...(profile.credentials.length === 0
    ? []
    : [`- The secret name is at most ${String(profile.options.secretNameMax)} characters.`]),
  `- ${profile.runLive === null ? notTestedLive : `Run live on Malm ${profile.runLive}.`}`,
  '',
  'See [Sandboxes](/reference/sandboxes) for every provider and what the warnings mean.',
];

/** One provider's docs page as unformatted MDX, from its profile. */
export const renderSandboxProviderPage = (provider: SandboxProvider): string => {
  const profile = sandboxProfile(provider);
  const commands = setupCommands({
    name: profile.name,
    credentials: profile.credentials,
    blocker: 'secret_missing',
    secret: null,
  });
  const warnings = sandboxFactWarnings(provider, true);
  const lines: string[] = [
    '---',
    `title: 'Sandbox: ${profile.name}'`,
    `description: '${profile.credentials.length === 0 ? `Select ${profile.name} and run an eval on it; it needs no secret.` : `Create what ${profile.name} needs, store it as a sandbox secret and run an eval on it.`}'`,
    `sidebarTitle: '${profile.name}'`,
    '---',
    '',
    '{/* Generated by `pnpm docs:reference`; do not edit. */}',
    '',
    `Run trials on ${code(profile.name)}. \`malm sandboxes show ${profile.name}\` prints the same steps for your server.`,
    '',
    'Before you start, follow [Run an eval](/guides/run-an-eval): a running server, a signed-in CLI and an eval ID (`malm eval list` shows yours).',
    '',
  ];
  if (profile.credentials.length > 0) {
    lines.push(
      '## Create at the provider',
      '',
      'Export each variable in your own terminal.',
      '',
      ...table(
        ['Variable', 'What it is', 'Create it at', 'Format'],
        profile.credentials.map((credential) => [
          code(credential.name),
          mdxText(credential.description),
          credential.createAt.startsWith('https://')
            ? `[Create the key](${credential.createAt})`
            : mdxText(credential.createAt),
          credential.shape === null ? 'No documented format.' : shapeWords(credential.name),
        ]),
      ),
      '',
      ...(profile.credentials.length === 1
        ? [
            "This variable is for Malm's own sandbox secret. An eval's `env` can use the same name for a trial secret: the trial sees its own value, never this one.",
          ]
        : [
            "These variables are for Malm's own sandbox secret. An eval's `env` can use the same names for trial secrets: the trial sees its own values, never these.",
          ]),
      '',
    );
  }
  lines.push(...commandsSection(profile, commands));
  lines.push(...warningsSection(profile, warnings), ...limitsSection(profile));
  return lines.join('\n');
};
