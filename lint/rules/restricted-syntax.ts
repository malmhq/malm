// Project-specific lint rule (ESLint rule API, run by oxlint as a JS plugin).
// The same options as ESLint's no-restricted-syntax, which oxlint does not implement: [{ selector, message }].
export default {
  meta: {
    type: 'suggestion',
    schema: {
      type: 'array',
      items: {
        type: 'object',
        properties: { selector: { type: 'string' }, message: { type: 'string' } },
        required: ['selector', 'message'],
        additionalProperties: false,
      },
    },
  },
  create(context) {
    const visitors = {};
    for (const { selector, message } of context.options) {
      const previous = visitors[selector];
      visitors[selector] = (node) => {
        previous?.(node);
        context.report({ node, message });
      };
    }
    return visitors;
  },
};
