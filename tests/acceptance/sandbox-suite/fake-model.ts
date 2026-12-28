/**
 * A fake Anthropic `/v1/messages` and OpenAI `/v1/responses` server, so trials run
 * without a model key. `/v1/responses` serves Codex: it runs each
 * "fake-run: `<command>`" the prompt names through `exec_command`, then reports.
 * It scripts Claude Code from the prompt it is given: it runs the `semver`
 * commands the prompt names, one per turn, then reports. The canary evals
 * `claude-cli-npm` (one call, passes) and `claude-fail-call-limit` (three calls,
 * breaks its one-call limit) therefore pass and fail the same way every time.
 * `claude-mcp-stdio-npm` records one thought on its sequential-thinking server,
 * then writes `answer.txt`.
 *
 *   node tests/acceptance/sandbox-suite/fake-model.ts [port]
 */
import { createServer } from 'node:http';
import type { ServerResponse } from 'node:http';
import { bodySchema, responsesBodySchema, toolInputSchema } from './fake-model.schema.ts';
import type { z } from 'zod';
import type { blockSchema, messageSchema } from './fake-model.schema.ts';

type Block = z.infer<typeof blockSchema>;
type Message = z.infer<typeof messageSchema>;
type Body = z.infer<typeof bodySchema>;
type ResponsesBody = z.infer<typeof responsesBodySchema>;

type Step = { name: string; input: Record<string, unknown> };

type Reply = {
  id: string;
  type: 'message';
  role: 'assistant';
  model: string;
  content: (
    | { type: 'text'; text: string }
    | { type: 'tool_use'; id: string; name: string; input: Record<string, unknown> }
  )[];
  stop_reason: string | null;
  stop_sequence: null;
  usage: { input_tokens: number; output_tokens: number };
};

const blocks = (message: Message): Block[] =>
  typeof message.content === 'string' ? [{ type: 'text', text: message.content }] : message.content;

const firstPrompt = (messages: Message[]) =>
  messages
    .filter((message) => message.role === 'user')
    .flatMap(blocks)
    .map((block) => block.text ?? '')
    .join('\n');

const toolResults = (messages: Message[]) =>
  messages.flatMap(blocks).filter((block) => block.type === 'tool_result').length;

/** The commands a prompt asks for, in order: every "semver <version>" it names. */
const commandsFor = (prompt: string) =>
  [...prompt.matchAll(/`(semver \d+\.\d+\.\d+)`/gu)].map((match) => match[1] ?? '');

const thinkingTool = 'mcp__sequential-thinking__sequentialthinking';
const thoughtInput = {
  thought: '17 is prime: no integer from 2 to 4 divides it.',
  nextThoughtNeeded: false,
  thoughtNumber: 1,
  totalThoughts: 1,
};

/** Claude Code defers MCP tools: the model loads one with ToolSearch, then calls it. */
const thinkingSteps = (names: string[]): Step[] => [
  ...(names.includes('ToolSearch')
    ? [{ name: 'ToolSearch', input: { query: `select:${thinkingTool}`, max_results: 1 } }]
    : []),
  { name: thinkingTool, input: thoughtInput },
  { name: 'Bash', input: { command: 'echo done > answer.txt', description: 'Write answer' } },
];

/**
 * The in-sandbox black-box evals script their own agent: "fake-mcp: <tool> <json>"
 * calls one MCP tool, then each "fake-run: `<command>`" runs one shell command.
 */
const directedSteps = (prompt: string, names: string[]): Step[] => {
  const mcp = [...prompt.matchAll(/fake-mcp: (\S+) (\{.*\})/gu)].flatMap((match) => {
    const tool = match[1] ?? '';
    return [
      ...(names.includes('ToolSearch')
        ? [{ name: 'ToolSearch', input: { query: `select:${tool}`, max_results: 1 } }]
        : []),
      // OpenCode quotes its prompt argument, so the quotes arrive escaped.
      {
        name: tool,
        input: toolInputSchema.parse(JSON.parse((match[2] ?? '{}').replaceAll('\\"', '"'))),
      },
    ];
  });
  // OpenCode names its shell tool in lower case.
  const shell = names.includes('bash') ? 'bash' : 'Bash';
  const run = [...prompt.matchAll(/fake-run: `([^`]+)`/gu)].map((match) => ({
    name: shell,
    input: { command: match[1] ?? '', description: 'Run command' },
  }));
  return [...mcp, ...run];
};

/** The task itself: later turns echo it back with escaped quotes. */
const firstUserText = (messages: Message[]) =>
  blocks(messages.find((entry) => entry.role === 'user') ?? { role: 'user', content: '' })
    .map((block) => block.text ?? '')
    .join('\n');

/** The analyst answers through Claude Code's structured-output tool: no findings is a valid report. */
const analystReport = { findings: [], recommendations: [] };

/** The tool calls a prompt asks for, in order. */
const stepsFor = (body: Body): Step[] => {
  const names = body.tools?.map((tool) => tool.name) ?? [];
  const prompt = firstPrompt(body.messages);
  const task = firstUserText(body.messages);
  if (/fake-(run|mcp): /u.test(task) && names.some((name) => /^bash$/iu.test(name))) {
    return directedSteps(task, names);
  }
  if (prompt.includes('sequential-thinking MCP server') && names.includes('Bash')) {
    return thinkingSteps(names);
  }
  return names.includes('Bash')
    ? commandsFor(prompt).map((command) => ({
        name: 'Bash',
        input: { command, description: 'Run semver' },
      }))
    : [];
};

/** The next assistant turn: a tool call per step still owed, then a closing report. */
const nextTurn = (body: Body) => {
  const steps = body.tools?.some((tool) => tool.name === 'StructuredOutput')
    ? [{ name: 'StructuredOutput', input: analystReport }]
    : stepsFor(body);
  const done = toolResults(body.messages);
  const step = steps[done];
  return step === undefined
    ? { text: steps.length ? `Ran ${String(done)} step(s). Done.` : 'OK' }
    : { tool: { id: `toolu_fake_${String(done + 1).padStart(4, '0')}`, step } };
};

const message = (body: Body, turn: ReturnType<typeof nextTurn>): Reply => ({
  id: 'msg_fake',
  type: 'message',
  role: 'assistant',
  model: body.model ?? 'fake',
  content: turn.tool
    ? [
        {
          type: 'tool_use',
          id: turn.tool.id,
          name: turn.tool.step.name,
          input: turn.tool.step.input,
        },
      ]
    : [{ type: 'text', text: turn.text }],
  stop_reason: turn.tool ? 'tool_use' : 'end_turn',
  stop_sequence: null,
  usage: { input_tokens: 10, output_tokens: 10 },
});

const send = (response: ServerResponse, event: string, data: unknown) => {
  response.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
};

const stream = (response: ServerResponse, full: Reply) => {
  response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
  send(response, 'message_start', {
    type: 'message_start',
    message: { ...full, content: [], stop_reason: null },
  });
  const block = full.content[0];
  if (block?.type === 'tool_use') {
    send(response, 'content_block_start', {
      type: 'content_block_start',
      index: 0,
      content_block: { type: 'tool_use', id: block.id, name: block.name, input: {} },
    });
    send(response, 'content_block_delta', {
      type: 'content_block_delta',
      index: 0,
      delta: { type: 'input_json_delta', partial_json: JSON.stringify(block.input) },
    });
  } else {
    send(response, 'content_block_start', {
      type: 'content_block_start',
      index: 0,
      content_block: { type: 'text', text: '' },
    });
    send(response, 'content_block_delta', {
      type: 'content_block_delta',
      index: 0,
      delta: { type: 'text_delta', text: block?.text ?? '' },
    });
  }
  send(response, 'content_block_stop', { type: 'content_block_stop', index: 0 });
  send(response, 'message_delta', {
    type: 'message_delta',
    delta: { stop_reason: full.stop_reason, stop_sequence: null },
    usage: { output_tokens: 10 },
  });
  send(response, 'message_stop', { type: 'message_stop' });
  response.end();
};

/** The shell commands a Codex prompt names with "fake-run: `<command>`", in order. */
const codexCommands = (body: ResponsesBody) =>
  [
    ...body.input
      .filter((item) => item.type === 'message' && item.role === 'user')
      .map((item) =>
        typeof item.content === 'string'
          ? item.content
          : (item.content ?? []).map((part) => part.text ?? '').join('\n'),
      )
      .join('\n')
      .matchAll(/fake-run: `([^`]+)`/gu),
  ].map((match) => match[1] ?? '');

/** Codex answers each call with a `function_call_output` item; a turn per command still owed. */
const streamResponses = (response: ServerResponse, body: ResponsesBody) => {
  const commands = codexCommands(body);
  const done = body.input.filter((item) => item.type === 'function_call_output').length;
  const command = commands[done];
  const item =
    command === undefined
      ? {
          type: 'message',
          id: `msg_fake_${String(done)}`,
          role: 'assistant',
          status: 'completed',
          content: [
            { type: 'output_text', text: `Ran ${String(done)} command(s). Done.`, annotations: [] },
          ],
        }
      : {
          type: 'function_call',
          id: `fc_fake_${String(done + 1)}`,
          call_id: `call_fake_${String(done + 1).padStart(4, '0')}`,
          name: 'exec_command',
          arguments: JSON.stringify({ cmd: command }),
          status: 'completed',
        };
  const shell = {
    id: `resp_fake_${String(done)}`,
    object: 'response',
    model: body.model ?? 'fake',
  };
  response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
  send(response, 'response.created', {
    type: 'response.created',
    response: { ...shell, status: 'in_progress', output: [] },
  });
  send(response, 'response.output_item.added', {
    type: 'response.output_item.added',
    output_index: 0,
    item,
  });
  send(response, 'response.output_item.done', {
    type: 'response.output_item.done',
    output_index: 0,
    item,
  });
  send(response, 'response.completed', {
    type: 'response.completed',
    response: {
      ...shell,
      status: 'completed',
      output: [item],
      usage: { input_tokens: 10, output_tokens: 10, total_tokens: 20 },
    },
  });
  response.end();
};

const fail = (response: ServerResponse, error: unknown, body: unknown) => {
  // A bad script fails this request only; the server must outlive it.
  process.stderr.write(`fake model: ${String(error)}\n`);
  response.writeHead(500, { 'content-type': 'application/json' });
  response.end(JSON.stringify(body));
};

const answerMessages = (response: ServerResponse, text: string) => {
  try {
    const body = bodySchema.parse(JSON.parse(text || '{}'));
    const full = message(body, nextTurn(body));
    if (body.stream) {
      stream(response, full);
      return;
    }
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(JSON.stringify(full));
  } catch (error) {
    fail(response, error, { type: 'error', error: { type: 'api_error', message: 'fake model' } });
  }
};

const answerResponses = (response: ServerResponse, text: string) => {
  try {
    streamResponses(response, responsesBodySchema.parse(JSON.parse(text || '{}')));
  } catch (error) {
    fail(response, error, { error: { type: 'server_error', message: 'fake model' } });
  }
};

const server = createServer((request, response) => {
  const chunks: Buffer[] = [];
  request.on('data', (chunk: Buffer) => chunks.push(chunk));
  request.on('end', () => {
    const path = (request.url ?? '').split('?')[0] ?? '';
    const text = Buffer.concat(chunks).toString('utf8');
    // Never answered: the agent waits, having recorded nothing, until a test kills it.
    if (text.includes('fake-hang')) {
      return;
    }
    if (request.method === 'POST' && path.endsWith('/responses')) {
      answerResponses(response, text);
    } else if (request.method === 'POST' && path.endsWith('/messages')) {
      answerMessages(response, text);
    } else {
      // count_tokens and anything else a client probes: a fixed small answer.
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ input_tokens: 10 }));
    }
  });
});

const port = Number(process.argv[2] ?? 8787);
// Listens on every interface: trial containers reach it through the host gateway.
server.listen(port, '0.0.0.0', () => {
  process.stdout.write(`fake model listening on ${String(port)}\n`);
});
