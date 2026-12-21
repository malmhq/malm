// Port of Biome's noImplicitAnyLet (oxlint JS plugin).
import { defineRule } from '@oxlint/plugins';
export default defineRule({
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
        if (
          declaration.type !== 'VariableDeclaration' ||
          declaration.kind === 'const' ||
          node.init ||
          node.id.typeAnnotation
        ) {
          return;
        }
        const loop = declaration.parent;
        if (
          (loop.type === 'ForInStatement' || loop.type === 'ForOfStatement') &&
          loop.left === declaration
        ) {
          return;
        }
        context.report({ node, messageId: 'implicitAny' });
      },
    };
  },
});
