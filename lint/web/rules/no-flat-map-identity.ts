// Port of Biome's noFlatMapIdentity (oxlint JS plugin).
import { defineRule, type ESTree } from '@oxlint/plugins';
function returnedExpression(fn: ESTree.ArrowFunctionExpression | ESTree.Function) {
  const { body } = fn;
  if (body?.type !== 'BlockStatement') {
    return body;
  }
  const [only] = body.body;
  return body.body.length === 1 && only?.type === 'ReturnStatement' ? only.argument : null;
}

export default defineRule({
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
        if (fn?.type !== 'ArrowFunctionExpression' && fn?.type !== 'FunctionExpression') {
          return;
        }
        const [param] = fn.params;
        if (fn.params.length !== 1 || param?.type !== 'Identifier') {
          return;
        }
        const returned = returnedExpression(fn);
        if (returned?.type === 'Identifier' && returned.name === param.name) {
          context.report({ node, messageId: 'identity' });
        }
      },
    };
  },
});
