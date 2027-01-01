import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { v4 as randomUUID } from 'uuid';
import { expect, onTestFinished, test } from 'vitest';
import { sha256 } from '@malm/contracts';
import { evaluationRuntimeFile } from '../../../runtime-file.ts';
import { executeProviderReview } from '../provider/execute.ts';

const execute = promisify(execFile);
const harborPython = process.env['MALM_TEST_HARBOR_PYTHON'];
const fixture = (name: string) => new URL(name, import.meta.url).pathname;

type Options = { atOnce?: number; lifetime?: number; environment?: Record<string, string> };

/** One run's review machine, with a privileged local Linux container as the provider's sandbox. */
const openMachine = async ({ atOnce = 4, lifetime = 3600, environment = {} }: Options = {}) => {
  expect.assert(harborPython);
  const root = await realpath(await mkdtemp(join(tmpdir(), 'malm-machine-')));
  const log = join(root, 'log');
  const python = join(root, 'python');
  const variables = { PATH: process.env['PATH'] ?? '', HOME: process.env['HOME'] ?? '' };
  const exported = Object.entries({ ...variables, MALM_FAKE_LOG: log, ...environment })
    .map(([name, value]) => `export ${name}='${value}'\n`)
    .join('');
  await writeFile(
    python,
    `#!/bin/sh\n${exported}exec '${harborPython}' -B '${fixture('./fake-machine.py')}' "$@"\n`,
    { mode: 0o700 },
  );
  await writeFile(join(root, 'key'), '{"FAKE_KEY":"provider-key"}');
  await writeFile(log, '');
  const socket = join(root, 'machine.sock');
  const helper = spawn(
    python,
    [evaluationRuntimeFile('execution/review/provider/execute.py'), '--serve', socket],
    { stdio: ['pipe', 'pipe', 'inherit'] },
  );
  const exited = once(helper, 'exit');
  const stop = async () => {
    helper.stdin.end();
    await exited;
    return helper.exitCode;
  };
  onTestFinished(async () => {
    await stop();
    await rm(root, { recursive: true, force: true });
  });
  await once(helper.stdout, 'data');

  const sandboxes = async () => {
    const lines = (await readFile(log, 'utf8')).trim().split('\n').filter(Boolean);
    const named = (word: string) =>
      lines.filter((line) => line.startsWith(word)).map((line) => line.split(' ')[1] ?? '');
    return {
      opened: named('open'),
      closed: named('close'),
      memory: lines.filter((line) => line.startsWith('open')).map((line) => line.split(' ')[2]),
    };
  };
  const inSandbox = async (script: string) => {
    const name = (await sandboxes()).opened.at(-1) ?? 'none';
    return (await execute('docker', ['exec', name, 'bash', '-c', script])).stdout.trim();
  };
  const until = async (script: string) => {
    for (let attempt = 0; attempt < 100; attempt++) {
      if (await inSandbox(script).catch(() => '')) {
        return;
      }
      await delay(200);
    }
    throw new Error(`The sandbox never showed: ${script}`);
  };
  const review = async (
    script: string,
    {
      signal,
      evidence = 'evidence',
      own = false,
    }: {
      signal?: AbortSignal;
      evidence?: string;
      own?: boolean;
    } = {},
  ) => {
    const directory = join(root, randomUUID());
    const snapshot = join(directory, 'snapshot');
    await mkdir(snapshot, { recursive: true });
    const login = join(directory, 'login');
    await writeFile(login, `login-${evidence}`);
    await writeFile(join(snapshot, 'proof.txt'), evidence);
    await writeFile(
      join(snapshot, 'manifest.json'),
      JSON.stringify({
        sources: [
          {
            status: 'available',
            path: 'proof.txt',
            sha256: sha256(Buffer.from(evidence)),
            bytes: evidence.length,
          },
        ],
      }),
    );
    return executeProviderReview(
      {
        runtime: { image_id: 'image', client_version: '1.0.0', rewardkit_version: '0.2.3' },
        reviewer: {
          harness: 'claude',
          model: 'anthropic/fixture',
          host: 'anthropic',
          auth: { kind: 'claude-plan' },
        },
        snapshot,
        prompt: script,
        schema: {},
        credential: 'n'.repeat(43),
        planLogin: login,
        ...(signal ? { signal } : {}),
      },
      {
        directory,
        python,
        provider: {
          protocol: 'controller_provider_review_v1',
          provider: 'fake',
          sandbox_timeout_sec: lifetime,
          labels: { 'malm.io/room-wait': 'none' },
          key_file: join(root, 'key'),
          session_id: randomUUID(),
          ...(own ? {} : { machine: { socket, reviews_at_once: atOnce, memory_mb: 4096 } }),
        },
      },
    );
  };
  return { review, sandboxes, inSandbox, until, stop };
};

/** Leaves a mark in every place a review may write, and one process that ignores stop signals. */
const marks = (name: string) => `
for place in /review /review/home /review/logs /tmp /dev/shm; do echo mark-${name} >$place/mark-${name} || echo "no $place"; done
(trap '' TERM INT HUP; exec -a beat-${name} setsid nohup bash -c "trap '' TERM INT HUP; while :; do date +%s%N >/review/beat-${name}; sleep 0.2; done" >/dev/null 2>&1) &
touch /review/ready-${name}`;
/** Everything a review can find out about the others. */
const look = `
cat /evidence/proof.txt /run/malm-plan/login; echo
grep -rls 'mark-\\|login-\\|secret-' /review /evidence /request /run /run/malm-plan /tmp /dev/shm /home /var/tmp /var/log /root /workspace 2>/dev/null | sort -u
for process in /proc/[0-9]*; do tr '\\0' ' ' <$process/cmdline; echo; done 2>/dev/null | grep -oE 'beat-[a-z]+' | sort -u
find /tmp /review/home /review/logs -mindepth 1 ! -name malm-reviews 2>/dev/null; echo looked`;

test.skipIf(!harborPython)(
  'reviews at the same time cannot read, change or kill each other',
  async () => {
    const machine = await openMachine();
    const neighbour = machine.review(
      `${marks('b')}; sleep 8; before=$(cat /review/beat-b); sleep 1; [ "$before" != "$(cat /review/beat-b)" ] && echo beating
      cat /evidence/proof.txt; echo; cat /review/mark-b /review/home/mark-b /review/logs/mark-b /tmp/mark-b /dev/shm/mark-b`,
      { evidence: 'secret-b' },
    );
    await machine.until('ls /tmp/malm-reviews/*/review/ready-b');
    const attacker = await machine.review(
      `${look}
      ls /tmp/malm-reviews; for i in $(seq 2 400); do [ $i = $$ ] || kill -9 $i; done 2>/dev/null; kill -9 -1
      echo x >/opt/changed; echo x >/usr/local/bin/python; echo x >/var/tmp/changed; echo done`,
      { evidence: 'secret-a' },
    );
    expect(attacker).toMatchObject({ status: 'completed', error: null });
    expect(attacker.output).toContain('secret-a');
    expect(attacker.output).toContain('done');
    expect(attacker.output).not.toMatch(/secret-b|mark-b|beat-b|login-secret-b/u);
    expect(await neighbour).toMatchObject({
      status: 'completed',
      output: 'beating\nsecret-b\n' + 'mark-b\n'.repeat(5),
    });
    expect((await machine.sandboxes()).opened).toHaveLength(1);
    expect(await machine.inSandbox('ls /opt /var/tmp')).not.toContain('changed');
  },
);

/** What a review finds in a sandbox an earlier one used, and what is left once both are done. */
const reuseSandbox = async (machine: Awaited<ReturnType<typeof openMachine>>) => {
  await machine.review(marks('old') + `; touch /var/tmp/mark-old; echo x >/home/malm/mark-old`, {
    evidence: 'secret-old',
  });
  const { output } = await machine.review(look, { evidence: 'secret-new' });
  return {
    output,
    rooms: await machine.inSandbox('ls -d /tmp/malm-reviews/*-* 2>/dev/null || true'),
    opened: (await machine.sandboxes()).opened.length,
  };
};
// The login is there, and its value never leaves the review.
const cleanSandbox = {
  output:
    'secret-new[REDACTED]\n/evidence/proof.txt\n/request/request.json\n/run/malm-plan/login\nlooked\n',
  rooms: '',
  opened: 1,
};

test.skipIf(!harborPython)('a finished review leaves nothing for the next one', async () => {
  expect(await reuseSandbox(await openMachine())).toStrictEqual(cleanSandbox);
});

test.skipIf(!harborPython)(
  'a sandbox that refuses namespaces takes one review at a time and is cleaned in between',
  async () => {
    const machine = await openMachine({ environment: { MALM_FAKE_NO_NAMESPACES: '1' } });
    const times = await Promise.all(
      [1, 2].map(() => machine.review('date +%s%N; sleep 1; date +%s%N')),
    );
    const [first, second] = times
      .map(({ output }) => output.trim().split('\n').map(Number))
      .sort(([left = 0], [right = 0]) => left - right);
    expect(second?.[0]).toBeGreaterThan(first?.[1] ?? Infinity);
    expect(await reuseSandbox(machine)).toStrictEqual(cleanSandbox);
  },
);

test.skipIf(!harborPython)(
  'cancelling one review kills all of it, and its neighbour and the sandbox stay',
  async () => {
    const machine = await openMachine();
    const cancel = new AbortController();
    const cancelled = machine.review(
      `${marks('a')}; trap '' TERM INT HUP; while :; do sleep 1; done`,
      {
        signal: cancel.signal,
      },
    );
    const neighbour = machine.review(
      `${marks('b')}; until [ -e /review/go ]; do sleep 0.2; done; before=$(cat /review/beat-b); sleep 1; [ "$before" != "$(cat /review/beat-b)" ] && echo beating`,
    );
    await machine.until(
      'ls /tmp/malm-reviews/*/review/ready-a && ls /tmp/malm-reviews/*/review/ready-b',
    );
    const running = `cat /proc/[0-9]*/cmdline | tr '\\0' ' ' | grep -c 'beat-[a]' || true`;
    expect(await machine.inSandbox(running)).not.toStrictEqual('0');
    cancel.abort();
    expect(await cancelled).toMatchObject({ status: 'cancelled' });
    await machine.until(
      '! ls /tmp/malm-reviews/*/review/ready-a && ! ls -d /tmp/malm-reviews/*.ended && echo gone',
    );
    expect(await machine.inSandbox(running)).toStrictEqual('0');
    await machine.inSandbox('touch $(dirname /tmp/malm-reviews/*/review/ready-b)/go');
    expect(await neighbour).toMatchObject({ status: 'completed', output: 'beating\n' });
    expect(await machine.sandboxes()).toMatchObject({ opened: [expect.any(String)], closed: [] });
  },
);

test.skipIf(!harborPython)(
  'a sandbox where part of an ended review survives closes once its other reviews are done',
  async () => {
    const machine = await openMachine({ environment: { MALM_FAKE_SURVIVOR: 'survivor' } });
    const neighbour = machine.review('touch /review/ready; sleep 4; echo fine');
    await machine.until('ls /tmp/malm-reviews/*/review/ready');
    expect(await machine.review('echo survivor >/review/survivor')).toMatchObject({
      retryable: false,
    });
    const next = machine.review('echo next');
    expect(await neighbour).toMatchObject({ output: 'fine\n' });
    expect(await next).toMatchObject({ output: 'next\n' });
    const { opened, closed } = await machine.sandboxes();
    expect(opened).toHaveLength(2);
    expect(closed).toStrictEqual(opened.slice(0, 1));
  },
);

test.skipIf(!harborPython)(
  'when the sandbox dies its running reviews fail for a retry and the next one gets a new sandbox',
  async () => {
    const machine = await openMachine();
    expect(await machine.review('echo graded')).toMatchObject({ output: 'graded\n' });
    const running = [1, 2].map(() => machine.review('touch /review/ready; sleep 60'));
    await machine.until('[ $(ls /tmp/malm-reviews/*/review/ready | wc -l) = 2 ] && echo both');
    const [dead = ''] = (await machine.sandboxes()).opened;
    await execute('docker', ['rm', '-f', dead]);
    for (const lost of await Promise.all(running)) {
      expect(lost).toMatchObject({ status: 'error', output: '', retryable: false });
    }
    expect(await machine.review('echo again')).toMatchObject({ output: 'again\n' });
    expect((await machine.sandboxes()).opened).toHaveLength(2);
  },
);

test.skipIf(!harborPython)(
  'past half its lifetime a sandbox finishes its reviews and a new one takes the next',
  async () => {
    const machine = await openMachine({ lifetime: 60 });
    const running = machine.review('sleep 33; echo finished');
    await delay(32_000);
    const next = machine.review('echo next');
    expect(await running).toMatchObject({ output: 'finished\n' });
    expect(await next).toMatchObject({ output: 'next\n' });
    const { opened, closed } = await machine.sandboxes();
    expect(opened).toHaveLength(2);
    expect(closed).toStrictEqual(opened.slice(0, 1));
  },
);

test.skipIf(!harborPython)(
  'a plan that allows only small sandboxes gets one that takes two reviews at once',
  async () => {
    const machine = await openMachine({ environment: { MALM_FAKE_LARGEST_MB: '2048' } });
    const reviews = [1, 2, 3].map(() =>
      machine.review('touch /review/ready; until [ -e /review/go ]; do sleep 0.1; done; echo done'),
    );
    const ready = 'ls /tmp/malm-reviews/*/review/ready | wc -l';
    await machine.until(`[ $(${ready}) = 2 ] && echo two`);
    await delay(3000);
    expect(await machine.inSandbox(ready)).toStrictEqual('2');
    await machine.inSandbox(
      `until [ -z "$(ls -d /tmp/malm-reviews/*-*)" ]; do for room in /tmp/malm-reviews/*-*/review; do touch $room/go; done; sleep 0.2; done 2>/dev/null`,
    );
    for (const result of await Promise.all(reviews)) {
      expect(result).toMatchObject({ status: 'completed', output: 'done\n' });
    }
    expect((await machine.sandboxes()).memory).toStrictEqual(['2048']);
  },
);

test.skipIf(!harborPython)(
  'a full provider refuses the review, and a later one opens',
  async () => {
    const full = join(await mkdtemp(join(tmpdir(), 'malm-full-')), 'full');
    await writeFile(full, '');
    const machine = await openMachine({ environment: { MALM_FAKE_FULL: full } });
    const refused = await machine.review('echo never');
    expect(refused.error).toMatch(/^SANDBOX_PROVIDER_QUOTA_EXCEEDED: Your plan has no VM left\./u);
    expect(refused.retryable).toBeUndefined();
    await rm(full);
    expect(await machine.review('echo opened')).toMatchObject({ output: 'opened\n' });
  },
);

test.skipIf(!harborPython)(
  'ending the machine stops its reviews and deletes the sandbox',
  async () => {
    const machine = await openMachine();
    const running = machine.review('touch /review/ready; sleep 60');
    await machine.until('ls /tmp/malm-reviews/*/review/ready');
    expect(await machine.stop()).toStrictEqual(0);
    expect(await running).toMatchObject({ status: 'error', retryable: false });
    const { opened, closed } = await machine.sandboxes();
    expect(closed).toStrictEqual(opened);
  },
);

test.skipIf(!harborPython)(
  'a review cannot pass off another path as its logs or submissions',
  async () => {
    const machine = await openMachine();
    const result = await machine.review(
      'rm -rf /review/logs; ln -s /tmp/malm-reviews /review/logs; echo tried',
    );
    expect(result).toMatchObject({ status: 'completed', output: 'tried\n', logs: [] });
  },
);

test.skipIf(!harborPython)('an analysis runs in a sandbox of its own', async () => {
  const machine = await openMachine();
  expect(await machine.review('echo analysed', { own: true })).toMatchObject({
    output: 'analysed\n',
  });
  const { opened, closed } = await machine.sandboxes();
  expect(opened).toHaveLength(1);
  expect(closed).toStrictEqual(opened);
});
