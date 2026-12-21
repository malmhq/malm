// Port of Biome's useSimplifiedLogicExpression (oxlint JS plugin).
function isBoolean(node, value) {
  return node.type === 'Literal' && node.value === value;
}

function isNegation(node) {
  return node.type === 'UnaryExpression' && node.operator === '!';
}

// Only the truthiness of the result matters: a condition, the operand of `!`, or a logical operand there.
function inBooleanContext(node) {
  const { parent } = node;
  if (!parent) {
    return false;
  }
  if (isNegation(parent)) {
    return true;
  }
  if (
    [
      'IfStatement',
      'WhileStatement',
      'DoWhileStatement',
      'ForStatement',
      'ConditionalExpression',
    ].includes(parent.type)
  ) {
    return parent.test === node;
  }
  if (parent.type === 'LogicalExpression' && parent.operator !== '??') {
    return inBooleanContext(parent);
  }
  return false;
}

export default {
  meta: {
    type: 'suggestion',
    schema: [],
    messages: { simplify: 'Logical expression contains unnecessary complexity.' },
  },
  create(context) {
    return {
      LogicalExpression(node) {
        const { operator, left, right } = node;
        const redundant =
          (operator === '&&' &&
            (isBoolean(left, true) || (isBoolean(right, true) && inBooleanContext(node)))) ||
          (operator === '||' &&
            (isBoolean(left, false) || (isBoolean(right, false) && inBooleanContext(node)))) ||
          (operator === '??' &&
            left.type === 'Literal' &&
            left.value === null &&
            left.raw === 'null') ||
          (operator !== '??' && isNegation(left) && isNegation(right));
        if (redundant) {
          context.report({ node, messageId: 'simplify' });
        }
      },
    };
  },
};
