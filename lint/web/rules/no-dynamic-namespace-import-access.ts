// Port of Biome's noDynamicNamespaceImportAccess (oxlint JS plugin).
import { defineRule } from '@oxlint/plugins';
export default defineRule({
  meta: {
    type: 'suggestion',
    schema: [],
    messages: {
      dynamic:
        'Avoid accessing namespace imports dynamically, it can prevent efficient tree shaking and increase bundle size.',
    },
  },
  create(context) {
    return {
      ImportNamespaceSpecifier(node) {
        for (const variable of context.sourceCode.getDeclaredVariables(node)) {
          for (const { identifier } of variable.references) {
            const { parent } = identifier;
            if (
              parent.type === 'MemberExpression' &&
              parent.computed &&
              parent.object === identifier
            ) {
              context.report({ node: parent, messageId: 'dynamic' });
            }
          }
        }
      },
    };
  },
});
