// Web app rule (oxlint JS plugin). Port of the Biome plugin no-includes.grit.
export default {
  meta: {
    type: 'suggestion',
    schema: [],
    messages: {
      includes: 'Do not classify content with includes(). Use structured domain fields instead.',
    },
  },
  create(context) {
    return {
      'CallExpression[arguments.length=1] > MemberExpression.callee'(node) {
        const name = node.computed ? node.property.value : node.property.name;
        if (name === 'includes') {
          context.report({ node: node.object, messageId: 'includes' });
        }
      },
    };
  },
};
