// Port of Biome's noShoutyConstants (oxlint JS plugin).
export default {
  meta: {
    type: 'suggestion',
    schema: [],
    messages: { shouty: 'Redundant constant declaration.' },
  },
  create(context) {
    return {
      VariableDeclarator(node) {
        const { id, init } = node;
        if (node.parent.kind !== 'const' || node.parent.parent.type === 'ExportNamedDeclaration') {
          return;
        }
        if (id.type !== 'Identifier' || init?.type !== 'Literal' || init.value !== id.name) {
          return;
        }
        if (id.name !== id.name.toUpperCase() || id.name === id.name.toLowerCase()) {
          return;
        }
        const [variable] = context.sourceCode.getDeclaredVariables(node);
        const references = variable.references.filter((r) => !r.init);
        if (
          references.length !== 1 ||
          references.some((r) => r.identifier.parent.type === 'ExportSpecifier')
        ) {
          return;
        }
        context.report({ node, messageId: 'shouty' });
      },
    };
  },
};
