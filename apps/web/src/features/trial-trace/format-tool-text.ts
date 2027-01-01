import { z } from 'zod';

/** The saved value, or null when the text is not JSON, as when it was cut off. */
const jsonOf = (text: string) => {
  try {
    return z.json().parse(JSON.parse(text));
  } catch {
    return null;
  }
};

const jsonStart = /^\s*[[{]/u;
const jsonToken = /"(?:[^"\\]|\\.)*"|\s+|\{\s*\}|\[\s*\]|[[\]{},:]/gu;
const space = /\s/gu;
// Indentation grows with depth: 16,000 characters nested 1,000 deep would become 16 million.
const maxDepth = 50;

/** Re-indents a JSON object or array. Only the space between tokens changes, never a value. */
const indentJson = (text: string) => {
  if (!jsonStart.test(text) || jsonOf(text) === null) {
    return text;
  }
  let depth = 0;
  let deepest = 0;
  const line = (change: number) => {
    depth += change;
    deepest = Math.max(deepest, depth);
    return `\n${'  '.repeat(Math.min(depth, maxDepth))}`;
  };
  const indented = text.replaceAll(jsonToken, (token) => {
    if (token.startsWith('"')) {
      return token;
    }
    switch (token) {
      case '{':
      case '[': {
        return token + line(1);
      }
      case '}':
      case ']': {
        return line(-1) + token;
      }
      case ',': {
        return token + line(0);
      }
      case ':': {
        return ': ';
      }
      default: {
        // Space between tokens, or an empty pair.
        return token.replaceAll(space, '');
      }
    }
  });
  return deepest > maxDepth ? text : indented;
};

const item =
  /, \{'type': 'input_text', 'text': (?:'(?<single>(?:[^'\\\n]|\\.)*)'|"(?<double>(?:[^"\\\n]|\\.)*)")\}/guy;
const cutItem =
  /^, \{'type': 'input_text', 'text': (?:'(?<single>(?:[^'\\\n]|\\.)*\\?)'?|"(?<double>(?:[^"\\\n]|\\.)*\\?)"?)$/u;
const listStart = /^\[/u;
const beforeText = ", {'type': 'input_text', 'text': ";
const validEscape = /\\(?:[\\'nrt]|x[\da-f]{2}|u[\da-f]{4}|U00(?:0[\da-f]|10)[\da-f]{4})/gu;
const cutEscape = /\\(?:x[\da-f]?|u[\da-f]{0,3}|U[\da-f]{0,7})?$/u;
const backslash = /\\/u;
const shortEscapes: Record<string, string> = { n: '\n', r: '\r', t: '\t' };

/** The text a Python string literal stands for, or null when an escape in it is not one. */
const unescaped = (body: string, cut: boolean) => {
  const others = body.replaceAll(validEscape, '');
  if (backslash.test(cut ? others.replace(cutEscape, '') : others)) {
    return null;
  }
  const text = body.replaceAll(validEscape, (match) => {
    const code = match.slice(2);
    return code === ''
      ? (shortEscapes[match.slice(1)] ?? match.slice(1))
      : String.fromCodePoint(Number.parseInt(code, 16));
  });
  return text.isWellFormed() ? text : null;
};

/**
 * Harbor saves a Codex tool output as the Python text of a list, such as
 * `[{'type': 'input_text', 'text': '...'}]`. Returns the texts in it, or none when it is not
 * exactly that list, so that nothing is changed or lost. `cut` allows a list that stops early.
 */
const codexTexts = (saved: string, cut: boolean) => {
  // With a comma before the first item too, every item looks the same.
  const list = saved.replace(listStart, ', ');
  const items = [...list.matchAll(item)];
  const rest = list.slice(items.reduce((length, [match]) => length + match.length, 0));
  const last = cut ? cutItem.exec(rest) : null;
  if (rest !== ']' && last === null && !(cut && beforeText.startsWith(rest))) {
    return [];
  }
  const texts = [...items, ...(last === null ? [] : [last])].map((match) => {
    const { single, double } = match.groups ?? {};
    return unescaped(single ?? double ?? '', match === last);
  });
  const known = texts.filter((text) => text !== null);
  return known.length === texts.length ? known : [];
};

/** Puts each text on a new line. */
const joined = (texts: string[]) =>
  texts
    .map((text, index) => (index === texts.length - 1 || text.endsWith('\n') ? text : `${text}\n`))
    .join('');

/** A tool output as people read it, with the first line that stands for it when closed. */
export const formatOutput = (saved: string, { codex, cut }: { codex: boolean; cut: boolean }) => {
  const unpacked = codex ? codexTexts(saved, cut) : [];
  const texts = unpacked.length === 0 ? [saved] : unpacked;
  return { text: joined(texts.map(indentJson)), firstLine: joined(texts).split('\n')[0] ?? '' };
};

const newline = /\n/u;

/** A tool input as `name: value` lines, or only the text when that is all there is. */
export const formatInput = (saved: string) => {
  const fields = z.record(z.string(), z.json()).safeParse(jsonOf(saved)).data;
  if (fields === undefined) {
    return saved;
  }
  const entries = Object.entries(fields);
  const [first] = entries;
  if (entries.length === 1 && typeof first?.[1] === 'string') {
    return first[1];
  }
  return entries
    .map(([name, value]) => {
      const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
      return typeof value === 'string' && newline.test(text)
        ? `${name}:\n${text}`
        : `${name}: ${text}`;
    })
    .join('\n');
};
