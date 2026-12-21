// Web app rule (oxlint JS plugin). Port of the Biome plugin no-copy-separators.grit.
const separator = /[—·]/u;

export default {
  meta: {
    type: 'suggestion',
    schema: [],
    messages: {
      separator:
        'Do not use em-dash or middle-dot separators in copy. Use layout, separate labels, or a sentence.',
    },
  },
  create(context) {
    const check = (node) => {
      if (separator.test(context.sourceCode.getText(node))) {
        context.report({ node, messageId: 'separator' });
      }
    };
    return {
      Literal: (node) => {
        if (typeof node.value === 'string') {
          check(node);
        }
      },
      TemplateLiteral: check,
      JSXText: check,
    };
  },
};
