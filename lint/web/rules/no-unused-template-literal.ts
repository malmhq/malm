// Port of Biome's noUnusedTemplateLiteral (oxlint JS plugin).
import { defineRule } from '@oxlint/plugins';
export default defineRule({
  meta: {
    type: 'suggestion',
    schema: [],
    messages: {
      unused:
        'Do not use template literals if interpolation and special-character handling are not needed.',
    },
  },
  create(context) {
    return {
      TemplateLiteral(node) {
        if (node.expressions.length > 0 || node.parent.type === 'TaggedTemplateExpression') {
          return;
        }
        const [quasi] = node.quasis;
        if (quasi && !/[\n\r'"]/u.test(quasi.value.raw)) {
          context.report({ node, messageId: 'unused' });
        }
      },
    };
  },
});
