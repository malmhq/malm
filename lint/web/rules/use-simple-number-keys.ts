// Port of Biome's useSimpleNumberKeys (oxlint JS plugin).
import { defineRule } from '@oxlint/plugins';
export default defineRule({
  meta: {
    type: 'suggestion',
    schema: [],
    messages: {
      simple: 'Number literal member names should be base 10 and without numeric separators.',
    },
  },
  create(context) {
    return {
      Property(node) {
        const { key } = node;
        if (node.computed || key.type !== 'Literal') {
          return;
        }
        if (typeof key.value !== 'number' && typeof key.value !== 'bigint') {
          return;
        }
        if (key.raw !== null && /^0[0-9xXoObB]|_|n$/u.test(key.raw)) {
          context.report({ node: key, messageId: 'simple' });
        }
      },
    };
  },
});
