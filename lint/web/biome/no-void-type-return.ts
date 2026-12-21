// Port of Biome's noVoidTypeReturn (oxlint JS plugin).
const FUNCTIONS = new Set(['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression']);

export default {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      voidReturn: 'The function should not return a value because its return type is void.',
    },
  },
  create(context) {
    return {
      ReturnStatement(node) {
        if (
          !node.argument ||
          (node.argument.type === 'UnaryExpression' && node.argument.operator === 'void')
        ) {
          return;
        }
        let fn = node.parent;
        while (fn && !FUNCTIONS.has(fn.type)) {
          fn = fn.parent;
        }
        if (fn?.returnType?.typeAnnotation.type === 'TSVoidKeyword') {
          context.report({ node, messageId: 'voidReturn' });
        }
      },
    };
  },
};
