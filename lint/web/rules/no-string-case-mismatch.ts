// Port of Biome's noStringCaseMismatch (oxlint JS plugin).
import { defineRule, type ESTree } from '@oxlint/plugins';
const CASES = {
  toUpperCase: (s: string) => s.toUpperCase(),
  toLowerCase: (s: string) => s.toLowerCase(),
};

function caseMethod(node: ESTree.Node) {
  if (node.type !== 'CallExpression' || node.arguments.length !== 0) {
    return undefined;
  }
  const { callee } = node;
  if (callee.type !== 'MemberExpression' || callee.computed) {
    return undefined;
  }
  const { name } = callee.property;
  return name === 'toUpperCase' || name === 'toLowerCase' ? name : undefined;
}

function stringValue(node: ESTree.Node) {
  if (node.type === 'Literal' && typeof node.value === 'string') {
    return node.value;
  }
  if (node.type === 'TemplateLiteral' && node.expressions.length === 0) {
    return node.quasis[0]?.value.cooked;
  }
  return undefined;
}

export default defineRule({
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      mismatch:
        'This expression always returns false, because the string is converted and will never match',
    },
  },
  create(context) {
    function check(method: keyof typeof CASES | undefined, valueNode: ESTree.Node) {
      const value = stringValue(valueNode);
      if (method && typeof value === 'string' && CASES[method](value) !== value) {
        context.report({ node: valueNode, messageId: 'mismatch' });
      }
    }
    return {
      BinaryExpression(node) {
        if (!['===', '!==', '==', '!='].includes(node.operator)) {
          return;
        }
        check(caseMethod(node.left), node.right);
        check(caseMethod(node.right), node.left);
      },
      SwitchStatement(node) {
        const method = caseMethod(node.discriminant);
        for (const c of node.cases) {
          if (c.test) {
            check(method, c.test);
          }
        }
      },
    };
  },
});
