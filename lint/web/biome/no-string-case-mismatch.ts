// Port of Biome's noStringCaseMismatch (oxlint JS plugin).
const CASES = { toUpperCase: (s) => s.toUpperCase(), toLowerCase: (s) => s.toLowerCase() };

function caseMethod(node) {
  if (node.type !== 'CallExpression' || node.arguments.length !== 0) {
    return undefined;
  }
  const { callee } = node;
  if (callee.type !== 'MemberExpression' || callee.computed) {
    return undefined;
  }
  return Object.hasOwn(CASES, callee.property.name) ? callee.property.name : undefined;
}

function stringValue(node) {
  if (node.type === 'Literal' && typeof node.value === 'string') {
    return node.value;
  }
  if (node.type === 'TemplateLiteral' && node.expressions.length === 0) {
    return node.quasis[0].value.cooked;
  }
  return undefined;
}

export default {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      mismatch:
        'This expression always returns false, because the string is converted and will never match',
    },
  },
  create(context) {
    function check(method, valueNode) {
      const value = stringValue(valueNode);
      if (method && value !== undefined && CASES[method](value) !== value) {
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
};
