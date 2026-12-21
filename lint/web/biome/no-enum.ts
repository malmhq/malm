// Port of Biome's noEnum (oxlint JS plugin).
function isAmbient(node) {
  for (let current = node; current; current = current.parent) {
    if (current.declare) {
      return true;
    }
  }
  return false;
}

export default {
  meta: {
    type: 'suggestion',
    schema: [],
    messages: { enum: "Don't use enum" },
  },
  create(context) {
    if (/\.d\.[cm]?ts$/u.test(context.filename)) {
      return {};
    }
    return {
      TSEnumDeclaration(node) {
        if (!node.const && !isAmbient(node)) {
          context.report({ node, messageId: 'enum' });
        }
      },
    };
  },
};
