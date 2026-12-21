// Web app rule (oxlint JS plugin). Port of the Biome plugin no-scroll-listener.grit.
// Scroll listeners cause continuous reflow.
export default {
  meta: {
    type: 'suggestion',
    schema: [],
    messages: {
      scroll:
        'Do not listen to `scroll` directly. Use motion (`whileInView`, `useScroll`) or IntersectionObserver (rule/motion-through-tokens).',
    },
  },
  create(context) {
    return {
      "CallExpression[callee.property.name='addEventListener']"(node) {
        const [event] = node.arguments;
        const name =
          event?.type === 'Literal'
            ? event.value
            : event?.type === 'TemplateLiteral' && event.expressions.length === 0
              ? event.quasis[0].value.cooked
              : undefined;
        if (name === 'scroll') {
          context.report({ node: event, messageId: 'scroll' });
        }
      },
    };
  },
};
