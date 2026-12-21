// Port of Biome's noUnusedTemplateLiteral (oxlint JS plugin).
export default {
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
        if (!/[\n\r'"]/u.test(node.quasis[0].value.raw)) {
          context.report({ node, messageId: 'unused' });
        }
      },
    };
  },
};
