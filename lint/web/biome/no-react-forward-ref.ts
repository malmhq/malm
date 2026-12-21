// Port of Biome's noReactForwardRef (oxlint JS plugin).
export default {
  meta: {
    type: 'suggestion',
    schema: [],
    messages: {
      forwardRef:
        'Use of forwardRef is detected, which is deprecated. In React 19, pass ref as a prop instead.',
    },
  },
  create(context) {
    const names = new Set(['forwardRef']);
    return {
      ImportSpecifier(node) {
        if (node.imported.name === 'forwardRef') {
          names.add(node.local.name);
        }
      },
      CallExpression(node) {
        const { callee } = node;
        const isMember =
          callee.type === 'MemberExpression' &&
          !callee.computed &&
          callee.property.name === 'forwardRef';
        if (isMember || (callee.type === 'Identifier' && names.has(callee.name))) {
          context.report({ node, messageId: 'forwardRef' });
        }
      },
    };
  },
};
