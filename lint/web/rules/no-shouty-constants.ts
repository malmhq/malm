// Port of Biome's noShoutyConstants (oxlint JS plugin).
import { defineRule } from '@oxlint/plugins';
export default defineRule({
  meta: {
    type: 'suggestion',
    schema: [],
    messages: { shouty: 'Redundant constant declaration.' },
  },
  create(context) {
    return {
      VariableDeclarator(node) {
        const { id, init } = node;
        const declaration = node.parent;
        if (
          declaration.type !== 'VariableDeclaration' ||
          declaration.kind !== 'const' ||
          declaration.parent.type === 'ExportNamedDeclaration'
        ) {
          return;
        }
        if (id.type !== 'Identifier' || init?.type !== 'Literal' || init.value !== id.name) {
          return;
        }
        if (id.name !== id.name.toUpperCase() || id.name === id.name.toLowerCase()) {
          return;
        }
        const [variable] = context.sourceCode.getDeclaredVariables(node);
        if (variable === undefined) {
          return;
        }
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
});
