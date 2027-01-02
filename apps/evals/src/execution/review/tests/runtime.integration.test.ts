import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { parseJson } from '@malm/contracts';
import { evaluationRuntimeFile } from '../../../runtime-file.ts';
import { reviewBackendResultSchema } from '../review-runtime.schema.ts';
import { openReviewNetwork } from '../runtime/network.ts';

const execute = promisify(execFile);
// Run as the caller, like execute-review.ts, so cleanup can remove what the container wrote.
const user = `${String(process.getuid?.() ?? 1000)}:${String(process.getgid?.() ?? 1000)}`;
const image = process.env['MALM_JUDGE_TEST_IMAGE'];

/** What the real adapter and library in the reviewer image print for a Python script. */
const inReviewer = async (script: string) => {
  expect.assert(image);
  const { stdout } = await execute('docker', [
    'run',
    '--rm',
    '--user',
    user,
    '--network',
    'none',
    '--mount',
    `type=bind,src=${evaluationRuntimeFile('execution/review/review-adapter.py')},dst=/adapter.py,readonly`,
    image,
    'python',
    '-c',
    script,
  ]);
  return parseJson(stdout);
};
const loadAdapter = `import json, runpy, sys
runpy.run_path('/adapter.py')
loaded = lambda: any(name.startswith('litellm.') for name in sys.modules)
`;

// Trial and reviewer images share the base runtime-base.sh installs, so this covers both.
test.skipIf(!image)('the shared base has no Rust or Go parts that builds do not use', async () => {
  expect.assert(image);
  const script = `sed 's/-[^-]*-unknown-linux-gnu$//' /usr/local/lib/rustlib/components
cd /usr/local/go && ls -d api doc test src/go/doc 2>/dev/null || true`;
  const { stdout } = await execute('docker', ['run', '--rm', image, 'sh', '-c', script]);
  expect(stdout.trim().split('\n')).toStrictEqual([
    'rustc',
    'rust-std',
    'cargo',
    'rustfmt-preview',
    'clippy-preview',
    'rust-analysis',
    'src/go/doc',
  ]);
});

test.skipIf(!image)('the adapter starts without loading litellm', async () => {
  expect(await inReviewer(`${loadAdapter}print(json.dumps(loaded()))`)).toBe(false);
});

test.skipIf(!image)('a review whose agent reports no cost still gets the estimate', async () => {
  const price = `from rewardkit.agents import price_usage
tokens = {'input_tokens': 1000, 'output_tokens': 100}
print(json.dumps([price_usage({**tokens, 'models': {'openai/gpt-5': tokens}}) for _ in range(2)]))`;
  const priced = await inReviewer(loadAdapter + price);
  expect(priced).toMatchObject([{ cost_source: 'litellm_estimate' }, {}]);
  expect(priced).toStrictEqual(await inReviewer(`import json\n${price}`));
});

test.skipIf(!image)(
  'API-key reviewer adapter preserves terminal outcomes without exporting credentials',
  async () => {
    expect.assert(image);
    const root = await mkdtemp(join(tmpdir(), 'review-auth-boundary-'));
    try {
      await mkdir(join(root, 'fake/rewardkit'), { recursive: true });
      await mkdir(join(root, 'request'));
      await writeFile(join(root, 'fake/rewardkit/__init__.py'), '');
      await copyFile(
        new URL('./fake-agent.py', import.meta.url),
        join(root, 'fake/rewardkit/agents.py'),
      );
      await writeFile(
        join(root, 'fake/rewardkit/models.py'),
        [
          'class AgentJudge:',
          '    timeout = None',
          '',
          '    def __init__(self, **kwargs):',
          '        self.__dict__.update(kwargs)',
          '',
        ].join('\n'),
      );
      await writeFile(
        join(root, 'request/request.json'),
        JSON.stringify({
          agent: 'codex',
          model: 'fixture',
          version: 'fixture',
          prompt: 'Inspect evidence',
          schema: { type: 'object' },
          timeout_seconds: 45,
        }),
      );
      for (const [status, error] of [
        ['startup-timeout', 'TimeoutError during backend startup: no exception message'],
        ['completed', null],
        ['error', 'RuntimeError during model execution: Controlled backend error'],
        ['cancelled', 'Reviewer was cancelled'],
      ] as const) {
        const work = join(root, status);
        await mkdir(join(work, 'review'), { recursive: true });
        const { stdout }: { stdout: string } = await execute('docker', [
          'run',
          '--rm',
          '--user',
          user,
          '--network',
          'none',
          '--read-only',
          '--tmpfs',
          '/tmp',
          '--mount',
          `type=bind,src=${join(root, 'fake')},dst=/fake,readonly`,
          '--mount',
          `type=bind,src=${join(root, 'request')},dst=/request,readonly`,
          '--mount',
          `type=bind,src=${join(work, 'review')},dst=/review`,
          '--mount',
          `type=bind,src=${evaluationRuntimeFile('execution/review/review-adapter.py')},dst=/adapter.py,readonly`,
          '--env',
          'PYTHONPATH=/fake',
          '--env',
          'OPENAI_API_KEY=fixture-only-key',
          '--env',
          `FIXTURE_MODE=${status}`,
          image,
          'python',
          '/adapter.py',
        ]);
        const result = reviewBackendResultSchema.parse(parseJson(stdout));
        expect(result).toStrictEqual({
          status: status === 'startup-timeout' ? 'timed_out' : status,
          output: status === 'completed' ? '{}' : '',
          usage: {},
          logs: [],
          error,
        });
        expect(stdout.includes('fixture-only-key')).toStrictEqual(false);
        // Without the file tool, a Claude reviewer can only save a result through the shell.
        expect(
          parseJson(await readFile(join(work, 'review/home/.claude/settings.json'), 'utf8')),
        ).toStrictEqual({ permissions: { allow: ['Read', 'Glob', 'Grep', 'Bash', 'Write'] } });
        if (status === 'startup-timeout') {
          continue;
        }
        expect(await readFile(join(work, 'review/backend-cleaned'), 'utf8')).toStrictEqual('yes');
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  },
);

test.skipIf(!image)(
  'reviewer filesystem is read-only and egress is restricted to model hosts',
  async () => {
    expect.assert(image);
    const root = await mkdtemp(join(tmpdir(), 'review-network-boundary-'));
    const network = await openReviewNetwork(
      { image_id: image, client_version: '2.1.284', rewardkit_version: '0.2.3' },
      {
        harness: 'claude',
        model: 'anthropic/fixture',
        host: 'anthropic' as const,
        auth: { kind: 'api-key', key_env: 'TEST_KEY' },
      },
    );
    try {
      await writeFile(join(root, 'original.txt'), 'unchanged');
      const script = `
import json, socket, ssl
from pathlib import Path
checks = {}
try:
    Path('/evidence/original.txt').write_text('changed')
    checks['readonly'] = False
except OSError:
    checks['readonly'] = True
def connect(host):
    with socket.create_connection(('model-egress', 3128), timeout=15) as peer:
        peer.sendall(('CONNECT '+host+':443 HTTP/1.1\\r\\nHost: '+host+'\\r\\n\\r\\n').encode())
        data = b''
        while b'\\r\\n\\r\\n' not in data:
            data += peer.recv(4096)
        return data.split(b'\\r\\n')[0].decode()
checks['denied'] = '403' in connect('example.com')
checks['model'] = '200' in connect('api.anthropic.com')
try:
    socket.create_connection(('example.com', 443), timeout=3).close()
    checks['direct_blocked'] = False
except OSError:
    checks['direct_blocked'] = True
print(json.dumps(checks))
`;
      const { stdout }: { stdout: string } = await execute('docker', [
        'run',
        '--rm',
        '--network',
        network.network,
        '--read-only',
        '--mount',
        `type=bind,src=${root},dst=/evidence,readonly`,
        image,
        'python',
        '-c',
        script,
      ]);
      expect(parseJson(stdout)).toStrictEqual({
        readonly: true,
        denied: true,
        model: true,
        direct_blocked: true,
      });
      expect(await readFile(join(root, 'original.txt'), 'utf8')).toStrictEqual('unchanged');
    } finally {
      await network.close();
      await rm(root, { recursive: true, force: true });
    }
  },
);
