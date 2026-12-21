// Port of Biome's noEvolvingTypes (oxlint JS plugin).
function evolves(init) {
  if (!init) {
    return true;
  }
  if (init.type === 'Literal' && init.raw === 'null') {
    return true;
  }
  return init.type === 'ArrayExpression' && init.elements.length === 0;
}

export default {
  meta: {
    type: 'suggestion',
    schema: [],
    messages: {
      evolving:
        'The type of this variable may evolve implicitly to any type, including the any type. Add an explicit type or initialization to avoid implicit type evolution.',
    },
  },
  create(context) {
    if (!/\.[cm]?tsx?$/u.test(context.filename)) {
      return {};
    }
    return {
      VariableDeclarator(node) {
        const declaration = node.parent;
        if (node.id.type !== 'Identifier' || node.id.typeAnnotation) {
          return;
        }
        if (
          ['ForInStatement', 'ForOfStatement'].includes(declaration.parent.type) &&
          declaration.parent.left === declaration
        ) {
          return;
        }
        if (evolves(node.init)) {
          context.report({ node, messageId: 'evolving' });
        }
      },
    };
  },
};
