const BANNED_HOOKS = new Set(['useEffect', 'useLayoutEffect']);

const plugin = {
  meta: {
    name: 'malm',
  },
  rules: {
    'no-use-effect': {
      create(context) {
        return {
          CallExpression(node) {
            const callee = node.callee;
            if (callee.type === 'Identifier' && BANNED_HOOKS.has(callee.name)) {
              context.report({
                node: callee,
                message:
                  'useEffect and useLayoutEffect are banned. Derive during render, use useSyncExternalStore, or attach work to a ref callback or event handler.',
              });
              return;
            }
            if (
              callee.type === 'MemberExpression' &&
              callee.property.type === 'Identifier' &&
              BANNED_HOOKS.has(callee.property.name)
            ) {
              context.report({
                node: callee.property,
                message:
                  'useEffect and useLayoutEffect are banned. Derive during render, use useSyncExternalStore, or attach work to a ref callback or event handler.',
              });
            }
          },
        };
      },
    },
  },
};

export default plugin;
