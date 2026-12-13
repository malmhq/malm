import { createHash } from 'node:crypto';
import { expect, test } from 'vitest';
import { evalConfigSchema } from '@malm/eval-contracts';
import { buildInstallPlan, INSTALL_SCRIPT_NAME, UPLOAD_DIRECTORY } from './install-plan.ts';

const base = {
  evaluation_id: 'install-plan',
  name: 'Install plan fixture',
  company: {
    id: 'malm',
    name: 'Malm',
    logo_url: 'https://example.com/logo.png',
    product: { id: 'malm', name: 'Malm' },
  },
  agents: [
    {
      kind: 'codex' as const,
      model: 'gpt-5',
      auth: { kind: 'api-key' as const, key_env: 'OPENAI_API_KEY' },
    },
  ],
  env: { OPENAI_API_KEY: { kind: 'env' as const, from_env: 'OPENAI_API_KEY' } },
  settings: { concurrency: 1, repetitions: 1 },
  scenarios: [
    {
      id: 'scenario',
      prompt: 'Do the task.',
      requirements: [
        { id: 'output', kind: 'file', path: '/workspace/result', expect: { exists: true } },
      ],
    },
  ],
};

const cli = (source: unknown, setup?: string[]) =>
  evalConfigSchema.parse({
    ...base,
    ...(source === undefined ? {} : { source }),
    ...(setup === undefined ? {} : { setup }),
    interface: { kind: 'cli', command: 'tool' },
  });

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

test('an npm source installs the exact published version and wraps the command', () => {
  const plan = buildInstallPlan({
    config: cli({ kind: 'npm', package: 'tool-cli', version: '1.4.2' }),
  });
  expect(
    plan.script.split('\n').filter((line) => line.startsWith('npm install --global')),
  ).toStrictEqual([
    `npm install --global --foreground-scripts --no-audit --no-fund '--registry=https://registry.npmjs.org' '--userconfig=/dev/null' '--globalconfig=/nonexistent' 'tool-cli@1.4.2'`,
  ]);
  // The recorder replaces the installed executable and keeps the real one beside it.
  expect(plan.script).toContain('candidate="$(command -v tool)"');
  expect(plan.script).toContain('.malm-real-tool');
  expect(plan.commands).toStrictEqual(['tool']);
  expect(plan.uploads).toStrictEqual([]);
  expect(plan.sha256).toStrictEqual(sha256(plan.script));
});

test('a PyPI source installs into its own environment and links the command', () => {
  const plan = buildInstallPlan({
    config: cli({ kind: 'pypi', package: 'tool', version: '2.0.0' }),
  });
  expect(plan.script).toContain('python3 -m venv /opt/malm/candidate-python');
  expect(plan.script).toContain('/opt/malm/candidate-python/bin/python -m pip --isolated install');
  expect(plan.script).toContain("'tool==2.0.0'");
  expect(plan.script).toContain('ln -sf /opt/malm/candidate-python/bin/tool /usr/local/bin/tool');
  expect(plan.commands).toStrictEqual(['tool']);
});

test.each([
  [
    'go',
    {
      kind: 'go',
      package: 'example.com/tool/cmd/tool',
      module: 'example.com/tool',
      version: 'v1.2.3',
    },
    "GOBIN=/usr/local/bin go install 'example.com/tool/cmd/tool@v1.2.3'",
  ],
  [
    'cargo',
    { kind: 'cargo', package: 'tool', version: '1.2.3' },
    "cargo install --locked --version '=1.2.3' --bin tool --root /opt/malm/candidate 'tool'",
  ],
])('a %s source compiles inside the sandbox', (_kind, source, line) => {
  const plan = buildInstallPlan({ config: cli(source) });
  expect(plan.script).toContain(line);
  expect(plan.commands).toStrictEqual(['tool']);
});

test('a downloaded executable is uploaded and installed from the upload directory', () => {
  const config = cli({
    kind: 'download',
    url: 'https://example.com/tool-linux',
    sha256: 'd'.repeat(64),
  });
  const plan = buildInstallPlan({
    config,
    executable: { path: '/prepared/candidate.bin', sha256: 'd'.repeat(64), command: 'tool' },
  });
  expect(plan.uploads).toStrictEqual([
    { source: '/prepared/candidate.bin', target: `${UPLOAD_DIRECTORY}/candidate.bin` },
  ]);
  expect(plan.script).toContain(
    `install -m 0555 ${UPLOAD_DIRECTORY}/candidate.bin /opt/malm/candidate-bin/tool`,
  );
});

test('a Git build installs from the uploaded project folder', () => {
  const config = cli({
    kind: 'git-repository',
    url: 'https://example.com/tool.git',
    revision: 'a'.repeat(40),
    include: ['package.json', 'src'],
    build: { kind: 'node', package_manager: 'npm' },
  });
  const plan = buildInstallPlan({
    config,
    project: { path: '/prepared/project', install: { kind: 'node', package_manager: 'npm' } },
  });
  expect(plan.uploads).toStrictEqual([
    { source: '/prepared/project', target: `${UPLOAD_DIRECTORY}/project` },
  ]);
  expect(plan.script).toContain(`cd ${UPLOAD_DIRECTORY}/project`);
  expect(plan.script).toContain('npm ci --no-audit --no-fund');
  expect(plan.script).toContain(
    'npm install --global --foreground-scripts --no-audit --no-fund /opt/malm/package/*.tgz',
  );
});

test('a plugin folder loads the packaged files for the selected agent', () => {
  const config = evalConfigSchema.parse({
    ...base,
    source: { kind: 'local', path: 'plugin' },
    interface: { kind: 'plugin', format: 'codex', commands: ['tool'] },
  });
  const plan = buildInstallPlan({
    config,
    project: { path: '/prepared/project', install: 'plugin', format: 'codex' },
  });
  expect(plan.uploads).toStrictEqual([
    { source: '/prepared/project', target: `${UPLOAD_DIRECTORY}/project` },
  ]);
  expect(plan.script).toContain('mkdir -p /opt/malm/plugin');
  expect(plan.script).toContain('chown -R malm:malm /opt/malm/plugin');
  // The Codex marketplace entry is written from an encoded program, so decode it as the sandbox does.
  const encoded = /Buffer\.from\("([A-Za-z0-9+/=]+)"/u.exec(plan.script)?.[1];
  expect.assert(encoded);
  const marketplace = Buffer.from(encoded, 'base64').toString('utf8');
  expect(marketplace).toContain('/opt/malm/.agents/plugins/marketplace.json');
  expect(marketplace).toContain("path: './plugin'");
  expect(plan.script).toContain('.malm-real-tool');
});

test('setup commands run after the source install and before the recorder wrap', () => {
  const plan = buildInstallPlan({
    config: cli({ kind: 'npm', package: 'tool-cli', version: '1.4.2' }, [
      'npm install --global tool-helper@2.0.0',
    ]),
  });
  const lines = plan.script.split('\n');
  const install = lines.findIndex(
    (line) => line.startsWith('npm install --global') && line.includes('tool-cli'),
  );
  const setup = lines.indexOf('npm install --global tool-helper@2.0.0');
  const wrap = lines.findIndex((line) => line.includes('.malm-real-tool'));
  expect({ install, setup, wrap }).toStrictEqual({ install: 4, setup: 6, wrap: 7 });
});

test('setup commands may stand alone without a declared source', () => {
  const plan = buildInstallPlan({
    config: cli(undefined, ['curl --fail -o /usr/local/bin/tool https://example.com/tool']),
  });
  expect(plan.script).toContain('curl --fail -o /usr/local/bin/tool https://example.com/tool');
  expect(plan.script).toContain('candidate="$(command -v tool)"');
});

test('an evaluation that installs nothing has no script', () => {
  const config = evalConfigSchema.parse({
    ...base,
    env: { TOKEN: { secret: 'customer' } },
    interface: { kind: 'mcp-http', server_name: 'remote', url: 'https://example.com/mcp' },
  });
  expect(buildInstallPlan({ config })).toStrictEqual({
    script: '',
    sha256: sha256(''),
    checked: false,
    commands: [],
    uploads: [],
  });
  expect(INSTALL_SCRIPT_NAME).toBe('install.sh');
});
