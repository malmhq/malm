// Port of Biome's useImageSize (oxlint JS plugin).
import { defineRule } from '@oxlint/plugins';
export default defineRule({
  meta: {
    type: 'problem',
    schema: [],
    messages: { missingSize: 'Missing width or height attribute on img element.' },
  },
  create(context) {
    return {
      JSXOpeningElement(node) {
        if (node.name.type !== 'JSXIdentifier' || node.name.name !== 'img') {
          return;
        }
        const names = new Set(
          node.attributes.flatMap((a) => (a.type === 'JSXAttribute' ? [a.name.name] : [])),
        );
        if (!names.has('width') || !names.has('height')) {
          context.report({ node, messageId: 'missingSize' });
        }
      },
    };
  },
});
