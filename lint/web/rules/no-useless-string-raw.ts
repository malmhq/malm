// Port of Biome's noUselessStringRaw (oxlint JS plugin).
import { defineRule } from '@oxlint/plugins';
export default defineRule({
  meta: {
    type: 'suggestion',
    schema: [],
    messages: {
      useless: "String.raw is useless when the raw string doesn't contain any escape sequence.",
    },
  },
  create(context) {
    return {
      TaggedTemplateExpression(node) {
        const { tag } = node;
        if (tag.type !== 'MemberExpression' || tag.computed) {
          return;
        }
        if (
          tag.object.type !== 'Identifier' ||
          tag.object.name !== 'String' ||
          tag.property.name !== 'raw'
        ) {
          return;
        }
        if (node.quasi.quasis.every((q) => !q.value.raw.includes('\\'))) {
          context.report({ node, messageId: 'useless' });
        }
      },
    };
  },
});
