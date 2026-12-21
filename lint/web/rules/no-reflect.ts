// Web app rule (oxlint JS plugin). Port of the Biome plugin no-reflect.grit.
export default {
  meta: {
    type: 'suggestion',
    schema: [],
    messages: { reflect: 'Do not use Reflect. Validate untrusted values with a domain schema.' },
  },
  create(context) {
    return {
      "CallExpression > MemberExpression.callee[object.type='Identifier'][object.name='Reflect']"(
        node,
      ) {
        context.report({ node: node.property, messageId: 'reflect' });
      },
    };
  },
};
