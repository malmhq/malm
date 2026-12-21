// Port of Biome's noEmptyTypeParameters (oxlint JS plugin).
export default {
  meta: {
    type: 'suggestion',
    schema: [],
    messages: { empty: 'Using an empty type parameter list is confusing.' },
  },
  create(context) {
    return {
      TSTypeParameterDeclaration(node) {
        const owner = node.parent.type;
        if (
          node.params.length === 0 &&
          (owner === 'TSInterfaceDeclaration' || owner === 'TSTypeAliasDeclaration')
        ) {
          context.report({ node, messageId: 'empty' });
        }
      },
    };
  },
};
