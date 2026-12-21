// Port of Biome's noJsxLeakedDollar (oxlint JS plugin).
export default {
  meta: {
    type: 'problem',
    schema: [],
    messages: { leaked: 'Possible unintended `$` sign before a JSX expression.' },
  },
  create(context) {
    return {
      JSXText(node) {
        if (!node.value.endsWith('$')) {
          return;
        }
        const siblings = node.parent.children;
        const next = siblings[siblings.indexOf(node) + 1];
        if (
          next?.type !== 'JSXExpressionContainer' ||
          next.expression.type === 'JSXEmptyExpression'
        ) {
          return;
        }
        // A lone `$` before a single expression is treated as intentional (e.g. a price).
        if (node.value.trim() === '$' && siblings.length === 2) {
          return;
        }
        context.report({ node, messageId: 'leaked' });
      },
    };
  },
};
