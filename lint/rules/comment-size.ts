// Project-specific lint rule (ESLint rule API, run by oxlint as a JS plugin).
import { defineRule, type ESTree } from '@oxlint/plugins';

const maxLines = 2;
const maxLength = 160;
const directive = /^\s*(?:eslint-|oxlint-|global\s|globals\s|\/\s*<reference|@ts-)/u;

// Line comments on consecutive lines read as one comment.
const groupComments = (comments: ESTree.Comment[]) => {
  const groups: ESTree.Comment[][] = [];
  for (const comment of comments) {
    const group = groups.at(-1);
    const previous = group?.at(-1);
    if (
      group &&
      previous?.type === 'Line' &&
      comment.type === 'Line' &&
      previous.loc.end.line + 1 === comment.loc.start.line
    ) {
      group.push(comment);
    } else {
      groups.push([comment]);
    }
  }
  return groups;
};

const textLines = (group: ESTree.Comment[]) =>
  group
    .flatMap((comment) => comment.value.split('\n'))
    .map((line) => line.replace(/^\s*\*?\s?/u, '').trim())
    .filter((line) => line !== '');

export default defineRule({
  meta: {
    type: 'suggestion',
    schema: [],
    messages: {
      size: `Comments are at most ${maxLines} lines and ${maxLength} characters. Rename things so the code explains itself, and keep only the why.`,
    },
  },
  create(context) {
    return {
      Program() {
        const comments = context.sourceCode
          .getAllComments()
          .filter((comment) => comment.type !== 'Shebang' && !directive.test(comment.value));
        for (const group of groupComments(comments)) {
          const lines = textLines(group);
          const length = lines.reduce((total, line) => total + line.length, 0);
          const [first] = group;
          const last = group.at(-1);
          if (first && last && (lines.length > maxLines || length > maxLength)) {
            context.report({
              loc: { start: first.loc.start, end: last.loc.end },
              messageId: 'size',
            });
          }
        }
      },
    };
  },
});
