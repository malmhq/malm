// Port of Biome's noFlatMapIdentity (oxlint JS plugin).
function returnedExpression(fn) {
  if (fn.body.type !== 'BlockStatement') {
    return fn.body;
  }
  const [only] = fn.body.body;
  return fn.body.body.length === 1 && only.type === 'ReturnStatement' ? only.argument : null;
}

export default {
  meta: {
    type: 'suggestion',
    schema: [],
    messages: {
      identity:
        'Avoid unnecessary callback in flatMap call. You can just use flat to flatten the array.',
    },
  },
  create(context) {
    return {
      CallExpression(node) {
        const { callee } = node;
        if (
          callee.type !== 'MemberExpression' ||
          callee.computed ||
          callee.property.name !== 'flatMap'
        ) {
          return;
        }
        const [fn] = node.arguments;
        if (fn.type !== 'ArrowFunctionExpression' && fn.type !== 'FunctionExpression') {
          return;
        }
        if (fn.params.length !== 1 || fn.params[0].type !== 'Identifier') {
          return;
        }
        const returned = returnedExpression(fn);
        if (returned?.type === 'Identifier' && returned.name === fn.params[0].name) {
          context.report({ node, messageId: 'identity' });
        }
      },
    };
  },
};
