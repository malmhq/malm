// Web app rule (oxlint JS plugin). Port of the Biome plugin no-browser-dialogs.grit.
// Native dialogs block the event loop and cannot be styled or made accessible.
const dialogs = new Set(['window.alert', 'window.confirm', 'window.prompt', 'alert', 'confirm']);

export default {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      dialog:
        'Native browser dialogs are banned. Use the design-system Dialog/AlertDialog, or `toast` from sonner (rule/no-native-dialogs).',
    },
  },
  create(context) {
    return {
      CallExpression({ callee }) {
        if (dialogs.has(context.sourceCode.getText(callee).replaceAll(/\s/gu, ''))) {
          context.report({ node: callee, messageId: 'dialog' });
        }
      },
    };
  },
};
