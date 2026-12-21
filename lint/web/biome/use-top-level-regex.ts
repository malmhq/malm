// Port of Biome's useTopLevelRegex (oxlint JS plugin).
const FUNCTIONS = new Set(['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression']);

export default {
  meta: {
    type: 'suggestion',
    schema: [],
    messages: {
      topLevel:
        'This regex literal is not defined in the top level scope. This can lead to performance issues if this function is called frequently.',
    },
  },
  create(context) {
    return {
      'Literal[regex]'(node) {
        if (/[gy]/u.test(node.regex.flags)) {
          return;
        }
        for (let parent = node.parent; parent; parent = parent.parent) {
          if (FUNCTIONS.has(parent.type)) {
            context.report({ node, messageId: 'topLevel' });
            return;
          }
        }
      },
    };
  },
};
