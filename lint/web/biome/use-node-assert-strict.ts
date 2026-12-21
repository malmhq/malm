// Port of Biome's useNodeAssertStrict (oxlint JS plugin).
const LOOSE = new Set(['assert', 'node:assert']);

export default {
  meta: {
    type: 'suggestion',
    schema: [],
    messages: { strict: 'Use node:assert/strict instead.' },
  },
  create(context) {
    function check(source) {
      if (source?.type === 'Literal' && LOOSE.has(source.value)) {
        context.report({ node: source, messageId: 'strict' });
      }
    }
    return {
      'ImportDeclaration, ExportNamedDeclaration, ExportAllDeclaration, ImportExpression'(node) {
        check(node.source);
      },
      CallExpression(node) {
        if (node.callee.type === 'Identifier' && node.callee.name === 'require') {
          check(node.arguments[0]);
        }
      },
    };
  },
};
