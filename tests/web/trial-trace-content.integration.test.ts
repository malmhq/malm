import { chromium, type Browser, type Page, type Route } from 'playwright';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { dbUrl } from '../support/disposable-postgres.fixture.ts';
import { resultsSchema, traceSchema } from './trial-trace.schema.ts';
import {
  apiOrigin,
  appOrigin,
  startWebAppStack,
  type WebAppStack,
} from './web-app-stack.fixture.ts';

let stack: WebAppStack | undefined;
let browser: Browser | undefined;

beforeAll(async () => {
  if (!dbUrl) {
    return;
  }
  stack = await startWebAppStack();
  browser = await chromium.launch({ args: stack.browserArgs });
});

afterAll(async () => {
  await browser?.close();
  await stack?.close();
});

const text = (value: string, truncated = false) => ({ kind: 'plain', value, truncated });
const markdown = (value: string, truncated = false) => ({ kind: 'markdown', value, truncated });
const lines = (count: number, word: string) =>
  Array.from({ length: count }, (_, index) => `${word} ${String(index + 1)}`).join('\n');

interface CallOptions {
  output?: string;
  name?: string;
  truncated?: boolean;
}

const call = (
  label: string,
  input: Record<string, unknown>,
  { output, name = 'bash', truncated = false }: CallOptions = {},
) => ({
  id: `call-${label}`,
  name,
  label,
  input: text(JSON.stringify(input, null, 2)),
  outputs: output === undefined ? [] : [{ content: text(output, truncated) }],
});

const step = (
  step_id: number,
  [source, message]: [
    source: string,
    message: string | { kind: string; value: string; truncated: boolean },
  ],
  tool_calls: ReturnType<typeof call>[] = [],
) => ({
  step_id,
  source,
  message: typeof message === 'string' ? markdown(message) : message,
  tool_calls,
  outputs: [],
});

/** Opens the trace tab of a real finished trial whose stored steps are replaced by made-up ones. */
const openTrace = async (
  steps: ReturnType<typeof step>[],
  {
    agent = 'claude',
    checks,
    search = '',
  }: { agent?: string; checks?: unknown[]; search?: string } = {},
): Promise<Page> => {
  expect.assert(stack && browser);
  const member = await stack.createMember();
  const run = await stack.createFinishedExecution(member.organizationId);
  const trialId = run.trialIds[0];
  expect.assert(trialId);
  const page = await stack.signedInPage(browser, member.email);
  const { apiAddress } = stack;
  // route.fetch leaves from Node, which does not know the browser's made-up hosts.
  const fetched = async (route: Route) =>
    await route.fetch({ url: route.request().url().replace(apiOrigin, apiAddress) });
  await page.route(`**/traces/${trialId}`, async (route) => {
    const response = await fetched(route);
    const json = { ...traceSchema.parse(await response.json()), steps };
    await route.fulfill({ response, json });
  });
  await page.route('**/results', async (route) => {
    const response = await fetched(route);
    const body = resultsSchema.parse(await response.json());
    const trials = body.execution.trials.map((trial) => ({
      ...trial,
      coding_agent: agent,
      ...(checks === undefined ? {} : { checks }),
    }));
    await route.fulfill({ response, json: { ...body, execution: { ...body.execution, trials } } });
  });
  await page.goto(`${appOrigin}/executions/${run.executionId}/trials/${trialId}/trace${search}`);
  await page.getByRole('list', { name: 'Steps' }).waitFor();
  return page;
};

const rows = (page: Page) => page.getByRole('list', { name: 'Steps' }).getByRole('listitem');
const row = (page: Page, title: string) =>
  rows(page).filter({ has: page.getByText(title, { exact: true }) });
const heightOf = async (page: Page, content: string) => {
  const box = await page
    .locator('[data-message]')
    .filter({ hasText: content })
    .first()
    .boundingBox();
  return box?.height;
};

const failedCheck = (id: string, trace_step_id: number) => ({
  id,
  kind: 'requirement',
  verdict: 'failed',
  explanation: 'Not met.',
  details: { assertions: [], trace_step_id },
});

test.skipIf(!dbUrl)('system and user messages keep every tag and say who wrote them', async () => {
  const page = await openTrace(
    [
      step(1, ['system', '<skills_instructions>\n## Skills\n</skills_instructions>']),
      step(2, ['user', '<environment_context><cwd>/made-up</cwd></environment_context>']),
      step(3, ['agent', '**Ready** <img src=x onerror="document.title=\'ran\'">']),
    ],
    { agent: 'codex' },
  );
  const shown = await rows(page).allInnerTexts();
  expect(shown[0]).toContain(
    'System prompt\n\n<skills_instructions>\n## Skills\n</skills_instructions>',
  );
  expect(shown[1]).toContain(
    'User prompt\n\n<environment_context><cwd>/made-up</cwd></environment_context>',
  );
  // The agent's own message stays markdown, without its HTML.
  expect(shown[2]).toContain('Agent\n\nReady');
  expect(await page.locator('ol img[src="x"]').count()).toBe(0);
  expect(await page.title()).not.toBe('ran');
});

test.skipIf(!dbUrl)('a message over six lines opens and closes from the keyboard', async () => {
  const page = await openTrace([
    step(1, ['system', lines(200, 'rule')]),
    step(2, ['user', lines(6, 'ask')]),
    step(3, ['agent', lines(7, '- point')]),
  ]);
  await page.getByRole('button', { name: 'Show more' }).first().waitFor();
  expect(await page.getByRole('button', { name: 'Show more' }).count()).toBe(2);
  expect(await row(page, 'User prompt').getByRole('button').count()).toBe(0);
  expect(await heightOf(page, 'rule 1')).toBe(120);
  // Text that is cut off stays in the page for the browser's find.
  expect(await page.getByText('rule 200').count()).toBe(1);

  const toggle = row(page, 'System prompt').getByRole('button');
  expect(await toggle.getAttribute('aria-expanded')).toBe('false');
  await toggle.focus();
  await page.keyboard.press('Enter');
  await row(page, 'System prompt').getByRole('button', { name: 'Show less' }).waitFor();
  expect(await toggle.getAttribute('aria-expanded')).toBe('true');
  expect(await heightOf(page, 'rule 1')).toBe(4000);
  await toggle.scrollIntoViewIfNeeded();
  await page.keyboard.press('Enter');
  await row(page, 'System prompt').getByRole('button', { name: 'Show more' }).waitFor();
  expect(await heightOf(page, 'rule 1')).toBe(120);
});

test.skipIf(!dbUrl)('a tool call shows its input and output formatted, and closes', async () => {
  const exact = '{"id":12345678901234567890,"id":1.0,"note":"a\\u00e9 {x}","tags":[],"list":[1,2]}';
  const page = await openTrace([
    step(
      1,
      ['agent', 'Working.'],
      [
        call(
          'write',
          { path: '/made-up/a.txt', content: 'one\ntwo', options: { force: true } },
          { output: 'ok', name: 'write' },
        ),
        call('tool status', { command: 'tool status' }, { output: exact }),
        call(
          'tool cut',
          { command: 'tool cut', description: 'Cut' },
          {
            output: '{"a":[1,2',
            truncated: true,
          },
        ),
        call('sleep', { duration_ms: 50 }, { name: 'sleep' }),
        call('noop', {}, { name: 'noop' }),
      ],
    ),
  ]);
  const code = (title: string) => row(page, title).locator('pre').allTextContents();

  // The closed row keeps its first line on one line.
  expect(await row(page, 'tool status').getByText(exact).count()).toBe(1);

  await row(page, 'write').getByRole('button', { name: 'Show response' }).click();
  expect(await code('write')).toStrictEqual([
    'path: /made-up/a.txt\ncontent:\none\ntwo\noptions: {\n  "force": true\n}',
    'ok',
  ]);
  expect(await row(page, 'write').getByText('Input', { exact: true }).count()).toBe(1);
  expect(await row(page, 'write').getByText('Output', { exact: true }).count()).toBe(1);
  const hide = row(page, 'write').getByRole('button', { name: 'Hide response' });
  expect(await hide.getAttribute('aria-expanded')).toBe('true');
  await hide.focus();
  await page.keyboard.press('Space');
  await row(page, 'write').getByRole('button', { name: 'Show response' }).waitFor();
  expect(await code('write')).toStrictEqual([]);

  // An input that repeats the title is left out; numbers, repeated keys and escapes stay as saved.
  await row(page, 'tool status').getByRole('button', { name: 'Show response' }).click();
  expect(await code('tool status')).toStrictEqual([
    '{\n  "id": 12345678901234567890,\n  "id": 1.0,\n  "note": "a\\u00e9 {x}",\n  "tags": [],\n  "list": [\n    1,\n    2\n  ]\n}',
  ]);
  expect(await row(page, 'tool status').getByText('Output', { exact: true }).count()).toBe(0);

  // Opening another one closes it, and JSON that was cut off stays as saved.
  await row(page, 'tool cut').getByRole('button', { name: 'Show response' }).click();
  expect(await code('tool status')).toStrictEqual([]);
  expect(await code('tool cut')).toStrictEqual([
    'command: tool cut\ndescription: Cut',
    '{"a":[1,2',
  ]);
  expect(await row(page, 'tool cut').getByText('Truncated').count()).toBe(1);

  await row(page, 'sleep').getByRole('button', { name: 'Show input' }).click();
  expect(await code('sleep')).toStrictEqual(['duration_ms: 50']);
  await row(page, 'sleep').getByRole('button', { name: 'Hide input' }).waitFor();
  expect(await row(page, 'noop').getByRole('button').count()).toBe(0);
});

test.skipIf(!dbUrl)('Codex output is unpacked only when it matches exactly', async () => {
  const head = String.raw`[{'type': 'input_text', 'text': 'Done\nOutput:\n'}, {'type': 'input_text', 'text': `;
  const outputs: [name: string, saved: string, shown: string, truncated?: boolean][] = [
    [
      'quotes',
      String.raw`${head}'it\'s "ok" C:\\new\\temp \u2028 \U0001f600 é'}]`,
      'Done\nOutput:\nit\'s "ok" C:\\new\\temp \u2028 😀 é',
    ],
    ['double', String.raw`${head}"it's\tfine"}]`, "Done\nOutput:\nit's\tfine"],
    [
      'several',
      String.raw`${head}'one'}, {'type': 'input_text', 'text': '{"a": 1}'}]`,
      'Done\nOutput:\none\n{\n  "a": 1\n}',
    ],
    ['cut text', String.raw`${head}'first\nsec`, 'Done\nOutput:\nfirst\nsec', true],
    [
      'cut escape',
      String.raw`${head}'first\u20`,
      String.raw`Done
Output:
first\u20`,
      true,
    ],
    [
      'cut between',
      String.raw`[{'type': 'input_text', 'text': 'whole'}, {'type': 'inp`,
      'whole',
      true,
    ],
  ];
  const kept: [name: string, saved: string][] = [
    ['not marked cut', String.raw`${head}'first\nsec`],
    ['other kind', `[{'type': 'input_image', 'image_url': 'made-up'}]`],
    ['extra field', `[{'type': 'input_text', 'text': 'a', 'more': 1}]`],
    ['unknown escape', String.raw`[{'type': 'input_text', 'text': 'a\q'}]`],
    ['lone surrogate', String.raw`[{'type': 'input_text', 'text': 'a\ud83d'}]`],
    [
      'one bad item',
      String.raw`[{'type': 'input_text', 'text': 'good'}, {'type': 'input_text', 'text': 'a\q'}]`,
    ],
    ['trailing text', `[{'type': 'input_text', 'text': 'a'}] and more`],
  ];
  const all: [string, string, string, boolean?][] = [
    ...outputs,
    ...kept.map(([name, saved]): [string, string, string] => [name, saved, saved]),
  ];
  const steps = all.map(([name, saved, , truncated], index) =>
    step(
      index + 1,
      ['agent', ''],
      [call(name, { input: name }, { output: saved, name: 'exec', truncated: truncated ?? false })],
    ),
  );
  const page = await openTrace(steps, { agent: 'codex' });
  const seen: string[][] = [];
  for (const [name] of all) {
    const show = row(page, name).getByRole('button', { name: 'Show response' });
    if ((await show.count()) > 0) {
      await show.click();
    }
    seen.push([name, ...(await row(page, name).locator('pre').allTextContents())]);
  }
  expect(seen).toStrictEqual(all.map(([name, , shown]) => [name, shown]));

  // Another agent that prints the same text keeps it.
  const other = await openTrace(steps.slice(0, 1));
  expect(await row(other, 'quotes').locator('pre').allTextContents()).toStrictEqual([
    outputs[0]?.[1],
  ]);
});

test.skipIf(!dbUrl).each([
  ['codex', 'exec'],
  ['opencode', 'bash'],
])('an empty %s message shows no row, and its links still land', async (agent, name) => {
  const steps = [
    step(1, ['user', 'Do it.']),
    step(
      2,
      ['agent', ''],
      [
        call('first', { command: 'first' }, { output: 'a', name }),
        call('second', { command: 'second' }, { output: 'b', name }),
      ],
    ),
    step(3, ['agent', ' \n\n'], [call('third', { command: 'third' }, { output: 'c', name })]),
    step(4, ['agent', markdown('', true)]),
    step(5, ['agent', '']),
    step(6, ['agent', '']),
    step(7, ['agent', 'Finished.']),
  ];
  const checks = [failedCheck('on-calls', 2), failedCheck('on-nothing', 5)];
  const page = await openTrace(steps, { agent, checks, search: '?step=2' });
  const titles = await rows(page).locator('p.font-medium').allTextContents();
  expect(titles).toStrictEqual([
    'User prompt',
    'first',
    'second',
    'Requirement failed: on-calls',
    'third',
    'Agent',
    'Agent',
    'Requirement failed: on-nothing',
    'Agent',
  ]);
  expect(await page.locator('li[aria-current=true] p.font-medium').allTextContents()).toStrictEqual(
    ['first', 'second'],
  );
  expect(await page.getByRole('button', { name: /^Go to step/u }).count()).toBe(titles.length);
});

test.skipIf(!dbUrl)('a linked long message starts open', async () => {
  const page = await openTrace(
    [step(1, ['user', lines(20, 'ask')]), step(2, ['agent', lines(20, '- point')])],
    { search: '?step=2' },
  );
  await row(page, 'Agent').getByRole('button', { name: 'Show less' }).waitFor();
  expect(await row(page, 'User prompt').getByRole('button', { name: 'Show more' }).count()).toBe(1);
});

test.skipIf(!dbUrl).each([3, 20, 60])(
  'a linked step lands at the top with %i long messages above it',
  async (above) => {
    const page = await openTrace(
      [
        ...Array.from({ length: above }, (_, index) =>
          step(index + 1, [index % 2 === 0 ? 'system' : 'agent', lines(20, '- point')]),
        ),
        step(above + 1, ['agent', ''], [call('linked', { command: 'linked' }, { output: 'ok' })]),
        step(above + 2, ['agent', lines(60, '- after')]),
        step(above + 3, ['user', lines(6, 'ask')]),
        ...Array.from({ length: 12 }, (_, index) => step(above + 4 + index, ['agent', 'Next.'])),
      ],
      { search: `?step=${String(above + 1)}` },
    );
    await page.getByRole('button', { name: 'Show more' }).first().waitFor();
    // The same place as with no long message above: just below the pinned bar.
    await expect.poll(async () => (await row(page, 'linked').boundingBox())?.y).toBe(104);
  },
);

test.skipIf(!dbUrl)('the Tab key skips what a closed message hides', async () => {
  const filler = lines(8, '- point');
  const page = await openTrace([
    step(1, [
      'agent',
      `[seen](https://a.example) first\n\n${filler}\n\n[hidden](https://b.example)\n\n\`\`\`\n${'wide '.repeat(200)}\n\`\`\``,
    ]),
    step(2, ['agent', '[next](https://c.example)']),
  ]);
  const message = page.locator('[data-message]').first();
  const toggle = rows(page)
    .first()
    .getByRole('button', { name: /^Show (?:more|less)$/u });
  await toggle.waitFor();
  const focused = async (name: string) =>
    await page.locator(':focus').filter({ hasText: name }).count();
  const top = async () => await message.evaluate((node: { scrollTop: number }) => node.scrollTop);

  await page.getByText('seen', { exact: true }).focus();
  await page.keyboard.press('Tab');
  expect(await focused('Show more')).toBe(1);
  await page.keyboard.press('Tab');
  expect(await focused('next')).toBe(1);
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Shift+Tab');
  expect(await focused('seen')).toBe(1);
  expect(await top()).toBe(0);
  // The browser's find still reaches the hidden text.
  expect(await page.evaluate('window.find("hidden")')).toBe(true);

  await toggle.click();
  await page.getByText('seen', { exact: true }).focus();
  await page.keyboard.press('Tab');
  expect(await focused('hidden')).toBe(1);

  await toggle.click();
  await page.getByText('seen', { exact: true }).focus();
  await page.keyboard.press('Tab');
  expect(await focused('Show more')).toBe(1);
});

test.skipIf(!dbUrl)('closing long content keeps the reader at it', async () => {
  const page = await openTrace([
    step(1, ['user', lines(300, 'ask')]),
    step(2, ['agent', ''], [call('long', { command: 'long' }, { output: lines(300, 'row') })]),
    ...Array.from({ length: 80 }, (_, index) => step(index + 3, ['agent', 'Next.'])),
  ]);
  for (const [title, show, hide] of [
    ['long', 'Show response', 'Hide response'],
    ['User prompt', 'Show more', 'Show less'],
  ] as const) {
    const opener = row(page, title).getByRole('button', { name: show });
    if ((await opener.count()) > 0) {
      await opener.click();
    }
    await row(page, title).getByRole('button', { name: hide }).click();
    const box = await row(page, title).getByRole('button', { name: show }).boundingBox();
    expect.assert(box);
    // Below the pinned bar and inside the 720px window.
    expect(box.y).toBeGreaterThanOrEqual(64);
    expect(box.y).toBeLessThan(720);
  }
});

test.skipIf(!dbUrl)('deeply nested JSON stays as saved', async () => {
  const deep = `${'['.repeat(51)}1${']'.repeat(51)}`;
  const page = await openTrace([
    step(1, ['agent', ''], [call('deep', { command: 'deep' }, { output: deep })]),
  ]);
  expect(await row(page, 'deep').locator('pre').allTextContents()).toStrictEqual([deep]);
});
