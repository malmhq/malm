import { InvariantError } from '@malm/contracts';
import { fileURLToPath } from 'node:url';
import { Language, Parser, type Node } from 'web-tree-sitter';
import type { CliObservation, ShellSubmission } from '../../evidence/observations.schema.ts';
import type { CallObservations } from './call-observation-helpers.ts';

declare const MALM_SHELL_GRAMMAR: string | undefined;

let language: Promise<Language> | undefined;
const loadLanguage = () => {
  language ??= (async () => {
    await Parser.init();
    const url =
      typeof MALM_SHELL_GRAMMAR === 'undefined'
        ? import.meta.resolve('tree-sitter-bash/tree-sitter-bash.wasm')
        : new URL(MALM_SHELL_GRAMMAR, import.meta.url).href;
    return Language.load(fileURLToPath(url));
  })();
  return language;
};

const known = { status: 'known' } as const;
const unknown = (reason: string) => ({ status: 'unknown' as const, reason });

const simpleLiteral = (node: Node): string | null => {
  switch (node.type) {
    case 'word':
    case 'number':
      return /(?:\\|\*|\?|\[|\]|~|\{|\})/u.test(node.text) ? null : node.text;
    case 'raw_string':
      return node.text.slice(1, -1);
    case 'string_content':
      return node.text.replaceAll(/\\([\\"$`\n])/gu, (_, value: string) =>
        value === '\n' ? '' : value,
      );
    default:
      return null;
  }
};

/** Decode literals only. Never evaluate variables, substitutions, globs or shell code. */
const literalWord = (node: Node | null): string | null => {
  if (!node) {
    return null;
  }
  switch (node.type) {
    case 'command_name':
      return node.firstNamedChild ? literalWord(node.firstNamedChild) : null;
    case 'string':
    case 'concatenation': {
      const parts = node.namedChildren.map(literalWord);
      return parts.includes(null) ? null : parts.join('');
    }
    default:
      return simpleLiteral(node);
  }
};

const withTree = async <T>(command: string, use: (root: Node) => T): Promise<T> => {
  const grammar = await loadLanguage();
  const parser = new Parser();
  try {
    parser.setLanguage(grammar);
    const tree = parser.parse(command);
    if (!tree) {
      throw new InvariantError('The shell parser returned no syntax tree.');
    }
    try {
      return use(tree.rootNode);
    } finally {
      tree.delete();
    }
  } finally {
    parser.delete();
  }
};

const isSingleCommand = (node: Node | undefined) =>
  node?.type === 'command' ||
  (node?.type === 'redirected_statement' && node.childForFieldName('body')?.type === 'command');

/** Whole-submission facts that decide whether one command's result is known. */
const describeStructure = (root: Node, commandCount: number) => {
  const top = root.namedChildren.filter((node) => node.type !== 'comment');
  // Only stderr-to-stdout duplication preserves the output stream we captured.
  const redirects = root.descendantsOfType([
    'file_redirect',
    'heredoc_redirect',
    'herestring_redirect',
  ]);
  return {
    direct: top.length === 1 && isSingleCommand(top[0]),
    commandCount,
    pipeline: root.descendantsOfType('pipeline').length > 0,
    background: root.children.some((node) => node.type === '&'),
    transparentRedirects: redirects.every((node) => /^2\s*>&\s*1$/u.test(node.text)),
  };
};

type Structure = ReturnType<typeof describeStructure>;

const reasonsWhen = (checks: [boolean, string][]) =>
  checks.filter(([hit]) => hit).map(([, reason]) => reason);

const unresolvedReasons = (executable: string | null, words: (string | null)[]) =>
  reasonsWhen([
    [executable === null, 'The executable is unresolved; candidate invocation is not established.'],
    [
      words.slice(1).includes(null),
      'Arguments require shell expansion and have not been resolved.',
    ],
  ]);

const structureReasons = (structure: Structure) =>
  reasonsWhen([
    [structure.pipeline, 'A pipeline exit/output does not establish each process result.'],
    [
      !structure.pipeline && (!structure.direct || structure.commandCount !== 1),
      'Conditional, sequential or nested commands have only a submission-level result; individual execution is unknown.',
    ],
    [structure.background, 'A background command may still be running when the shell returns.'],
    [
      !structure.transparentRedirects,
      'Redirection changes captured streams and may fail before the candidate starts.',
    ],
  ]);

const shellResultReasons = (shell: ShellSubmission) =>
  reasonsWhen([
    [shell.state !== 'completed', `The native shell result is ${shell.state}.`],
    [shell.exit_code === null, 'The native shell exit status is missing.'],
    [
      shell.exit_code === 126 || shell.exit_code === 127,
      'The shell may have failed to launch the executable.',
    ],
  ]);

const executionFields = (shell: ShellSubmission, reason: string, directResult: boolean) => ({
  execution: directResult ? known : unknown(reason),
  exit_attribution: directResult ? known : unknown(reason),
  exit_code: directResult ? shell.exit_code : null,
});

const outputFields = (shell: ShellSubmission, reason: string, directResult: boolean) => {
  const outputKnown = directResult && shell.output_complete;
  return {
    output_attribution: outputKnown
      ? known
      : unknown(directResult ? 'Shell output is missing or truncated.' : reason),
    output: outputKnown ? shell.output : null,
    ...(outputKnown && shell.text_output != null ? { text_output: shell.text_output } : {}),
    output_complete: outputKnown,
    json_valid: outputKnown ? shell.json_valid : null,
  };
};

const observeCommand = (
  shell: ShellSubmission,
  { node, words }: { node: Node; words: (string | null)[] },
  structure: Structure,
): CliObservation => {
  const reasons = [
    ...unresolvedReasons(words[0] ?? null, words),
    ...structureReasons(structure),
    ...reasonsWhen([
      [
        node.namedChildren.some((child) => child.type === 'variable_assignment'),
        'Command-local environment assignments have not been resolved.',
      ],
    ]),
    ...shellResultReasons(shell),
  ];
  const directResult = reasons.length === 0;
  const reason = reasons.join(' ');
  const call: CliObservation = {
    id: `${shell.id}:${String(node.startIndex)}`,
    shell_call_id: shell.id,
    source_start: node.startIndex,
    source_end: node.endIndex,
    command: words,
    arguments: shell.arguments,
    ...(shell.timestamp ? { timestamp: shell.timestamp } : {}),
    ...executionFields(shell, reason, directResult),
    ...outputFields(shell, reason, directResult),
    evidence: shell.evidence,
  };
  if (!directResult) {
    shell.limitations.push(`${call.id}: ${reason}`);
  }
  return call;
};

/** The command's words, or null when it cannot be the target executable. */
const candidateWords = (node: Node, target: string | null) => {
  const name = node.childForFieldName('name');
  if (!name) {
    return null;
  }
  const executable = literalWord(name);
  if (executable !== null && executable !== target) {
    return null;
  }
  return [executable, ...node.childrenForFieldName('argument').map(literalWord)];
};

const interpretTree = (root: Node, shell: ShellSubmission, target: string | null) => {
  if (root.hasError) {
    shell.interpretation = 'invalid';
    shell.limitations.push(
      'Shell syntax is incomplete or unsupported by the Bash grammar. The full submission is retained.',
    );
    return [];
  }
  shell.interpretation = 'parsed';
  const commands = root.descendantsOfType('command');
  const structure = describeStructure(root, commands.length);
  const observations: CliObservation[] = [];
  for (const node of target === null ? [] : commands) {
    const words = candidateWords(node, target);
    if (words) {
      observations.push(observeCommand(shell, { node, words }, structure));
    }
  }
  return observations;
};

const interpretSubmission = async (
  shell: ShellSubmission,
  target: string | null,
): Promise<CliObservation[]> => {
  if (shell.command === null) {
    shell.interpretation = 'unsupported';
    shell.limitations.push(
      shell.state === 'conflicting'
        ? 'Conflicting command records are retained by reference; no command text was selected.'
        : 'The native shell command field could not be decoded; inspect the referenced tool arguments.',
    );
    return [];
  }
  return withTree(shell.command, (root) => interpretTree(root, shell, target));
};

/** All agents share attribution rules. Native shell results are never overwritten. */
export const interpretShellSubmissions = async (
  observations: CallObservations,
  target: string | null,
) => {
  for (const shell of observations.shell) {
    observations.cli.push(...(await interpretSubmission(shell, target)));
    observations.limitations.push(
      ...shell.limitations.map((reason) => `Shell call ${shell.id}: ${reason}`),
    );
  }
  return observations;
};
