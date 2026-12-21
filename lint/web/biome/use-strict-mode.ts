// Port of Biome's useStrictMode (oxlint JS plugin).
export default {
  meta: {
    type: 'suggestion',
    schema: [],
    messages: { strict: 'Unexpected absence of the directive "use strict".' },
  },
  create(context) {
    // shortcut: only `.cjs` counts as a script; a `.js` file under `"type": "commonjs"` is not checked.
    if (!context.filename.endsWith('.cjs')) {
      return {};
    }
    return {
      Program(node) {
        const directives = node.body.filter(
          (s) => s.type === 'ExpressionStatement' && typeof s.directive === 'string',
        );
        if (node.body.length > 0 && !directives.some((s) => s.directive === 'use strict')) {
          context.report({ node: node.body[0], messageId: 'strict' });
        }
      },
    };
  },
};
