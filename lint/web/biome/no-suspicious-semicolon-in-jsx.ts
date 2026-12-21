// Port of Biome's noSuspiciousSemicolonInJsx (oxlint JS plugin).
export default {
  meta: {
    type: 'problem',
    schema: [],
    messages: { semicolon: 'There is a suspicious semicolon in the JSX element.' },
  },
  create(context) {
    return {
      JSXText(node) {
        if (!/^;[^\S\n]*\n/u.test(node.value)) {
          return;
        }
        const siblings = node.parent.children;
        const previous = siblings[siblings.indexOf(node) - 1];
        if (previous?.type === 'JSXElement' || previous?.type === 'JSXFragment') {
          context.report({ node, messageId: 'semicolon' });
        }
      },
    };
  },
};
