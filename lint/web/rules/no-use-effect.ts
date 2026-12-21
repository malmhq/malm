// Web app rule (oxlint JS plugin). Was the Biome plugin no-use-effect.grit and the oxlint plugin
// no-use-effect.js; effects hide synchronization.
const bannedHooks = new Set(['useEffect', 'useLayoutEffect']);

export default {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      banned:
        'useEffect and useLayoutEffect are banned. Derive during render, use useSyncExternalStore, or attach work to a ref callback or event handler (rule/derive-dont-effect).',
    },
  },
  create(context) {
    return {
      CallExpression({ callee }) {
        const hook =
          callee.type === 'MemberExpression' && !callee.computed ? callee.property : callee;
        if (hook.type === 'Identifier' && bannedHooks.has(hook.name)) {
          context.report({ node: hook, messageId: 'banned' });
        }
      },
    };
  },
};
