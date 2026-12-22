// Port of Biome's useSingleJsDocAsterisk (oxlint JS plugin).
import { defineRule, type ESTree } from '@oxlint/plugins';
export default defineRule({
  meta: {
    type: 'suggestion',
    schema: [],
    messages: {
      start: 'JSDoc comment line should start with a single asterisk.',
      end: 'JSDoc comment line should end with a single asterisk.',
    },
  },
  create(context) {
    function report(comment: ESTree.Comment, index: number, text: string, messageId: string) {
      const line = comment.loc.start.line + index;
      const column = index === 0 ? comment.loc.start.column : 0;
      context.report({
        loc: { start: { line, column }, end: { line, column: column + text.length } },
        messageId,
      });
    }
    return {
      Program() {
        for (const comment of context.sourceCode.getAllComments()) {
          const { value } = comment;
          // `/***` banners and `/***/` are not JSDoc.
          if (
            comment.type !== 'Block' ||
            !value.startsWith('*') ||
            value.startsWith('**') ||
            value === '*'
          ) {
            continue;
          }
          const lines = value.split('\n');
          lines.forEach((line, index) => {
            if (index > 0 && line.trimStart().startsWith('**')) {
              report(comment, index, line, 'start');
            } else if (index === lines.length - 1 && line.trimEnd().endsWith('*')) {
              report(comment, index, line, 'end');
            }
          });
        }
      },
    };
  },
});
