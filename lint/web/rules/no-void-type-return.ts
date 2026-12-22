// Port of Biome's noVoidTypeReturn (oxlint JS plugin).
import { defineRule, type ESTree } from '@oxlint/plugins';
export default defineRule({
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
        let fn: ESTree.Node | null = node.parent;
        while (
          fn &&
          fn.type !== 'FunctionDeclaration' &&
          fn.type !== 'FunctionExpression' &&
          fn.type !== 'ArrowFunctionExpression'
        ) {
          fn = fn.parent;
        }
        if (fn?.returnType?.typeAnnotation.type === 'TSVoidKeyword') {
          context.report({ node, messageId: 'voidReturn' });
        }
      },
    };
  },
});
