/** The minimal evaluation the release check installs the packed CLI against. */
export const releaseCheckEvaluation = {
  name: 'Release check',
  evaluation_id: 'api-key-release-check',
  company: {
    id: 'example',
    name: 'Example',
    logo_url: 'https://example.invalid/logo.svg',
    product: { id: 'example', name: 'Example' },
  },
  interface: {
    kind: 'mcp-http',
    server_name: 'example',
    url: 'https://example.invalid/mcp',
  },
  env: {
    RELEASE_CLAUDE_KEY: { kind: 'env', from_env: 'MALM_RELEASE_CLAUDE_KEY' },
    RELEASE_CODEX_KEY: { kind: 'env', from_env: 'MALM_RELEASE_CODEX_KEY' },
    RELEASE_DEEPSEEK_KEY: { kind: 'env', from_env: 'MALM_RELEASE_DEEPSEEK_KEY' },
  },
  agents: [
    {
      kind: 'claude',
      model: 'claude-haiku-4-5-20251001',
      auth: { kind: 'api-key', key_env: 'RELEASE_CLAUDE_KEY' },
    },
    {
      kind: 'codex',
      model: 'gpt-6-luna',
      auth: { kind: 'api-key', key_env: 'RELEASE_CODEX_KEY' },
    },
    {
      kind: 'opencode',
      model: 'deepseek/deepseek-flash',
      auth: { kind: 'api-key', key_env: 'RELEASE_DEEPSEEK_KEY' },
    },
  ],
  settings: { repetitions: 1, concurrency: 1 },
  scenarios: [
    {
      id: 'read',
      prompt: 'Read the example status.',
      requirements: [
        { id: 'read', kind: 'mcp', match: { tool: 'status' }, expect: { success: true } },
      ],
    },
  ],
};
