// Port of Biome's noEvolvingTypes (oxlint JS plugin).
import { defineRule, type ESTree } from '@oxlint/plugins';
function evolves(init: ESTree.Expression | null) {
  if (!init) {
    return true;
  }
  if (init.type === 'Literal' && init.raw === 'null') {
    return true;
  }
  return init.type === 'ArrayExpression' && init.elements.length === 0;
}

export default defineRule({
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
        const loop = declaration.parent;
        if (
          (loop?.type === 'ForInStatement' || loop?.type === 'ForOfStatement') &&
          loop.left === declaration
        ) {
          return;
        }
        if (evolves(node.init)) {
          context.report({ node, messageId: 'evolving' });
        }
      },
    };
  },
});
