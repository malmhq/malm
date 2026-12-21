// Port of Biome's noImplicitAnyLet (oxlint JS plugin).
export default {
  meta: {
    type: 'suggestion',
    schema: [],
    messages: { implicitAny: 'This variable implicitly has the any type.' },
  },
  create(context) {
    if (!/\.[cm]?tsx?$/u.test(context.filename)) {
      return {};
    }
    return {
      VariableDeclarator(node) {
        const declaration = node.parent;
        if (declaration.kind === 'const' || node.init || node.id.typeAnnotation) {
          return;
        }
        if (
          ['ForInStatement', 'ForOfStatement'].includes(declaration.parent.type) &&
          declaration.parent.left === declaration
        ) {
          return;
        }
        context.report({ node, messageId: 'implicitAny' });
      },
    };
  },
};
