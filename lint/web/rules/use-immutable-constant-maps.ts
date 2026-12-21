// Web app rule (oxlint JS plugin). Port of the Biome plugin use-immutable-constant-maps.grit, which
// applies to constants files: an object literal assigned to a variable must be `as const`.
export default {
  meta: {
    type: 'suggestion',
    schema: [],
    messages: { asConst: 'Constant maps must use as const.' },
  },
  create(context) {
    return {
      VariableDeclarator({ init }) {
        const map = init?.type === 'TSSatisfiesExpression' ? init.expression : init;
        if (map?.type === 'ObjectExpression') {
          context.report({ node: init, messageId: 'asConst' });
        }
      },
    };
  },
};
