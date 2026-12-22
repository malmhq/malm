// Port of Biome's noMisrefactoredShorthandAssign (oxlint JS plugin).
import { defineRule } from '@oxlint/plugins';
export default defineRule({
  meta: {
    type: 'suggestion',
    schema: [],
    messages: { misrefactored: 'Variable appears on both sides of an assignment operation.' },
  },
  create(context) {
    const { sourceCode } = context;
    return {
      AssignmentExpression(node) {
        const operator = node.operator.slice(0, -1);
        if (
          !operator ||
          node.right.type !== 'BinaryExpression' ||
          node.right.operator !== operator
        ) {
          return;
        }
        if (sourceCode.getText(node.right.left) === sourceCode.getText(node.left)) {
          context.report({ node, messageId: 'misrefactored' });
        }
      },
    };
  },
});
