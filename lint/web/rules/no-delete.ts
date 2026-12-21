// Web app rule (oxlint JS plugin). Port of Biome's noDelete: deleting a property slows the object
// down and leaves holes in arrays. Build a new object, or use a Map for keyed data.
export default {
  meta: {
    type: 'suggestion',
    schema: [],
    messages: {
      delete: 'Do not use `delete`. Build a new object without the property, or use a Map.',
    },
  },
  create(context) {
    return {
      "UnaryExpression[operator='delete']"(node) {
        if (node.argument.type === 'MemberExpression' || node.argument.type === 'ChainExpression') {
          context.report({ node, messageId: 'delete' });
        }
      },
    };
  },
};
