// Web app rule (oxlint JS plugin). Port of the Biome plugin use-phosphor-icons.grit.
// Icons come from @phosphor-icons/react. One icon library, enforced.
const otherIconLibraries = new Set([
  'lucide-react',
  '@radix-ui/react-icons',
  'react-icons',
  '@heroicons/react',
]);

export default {
  meta: {
    type: 'suggestion',
    schema: [],
    messages: {
      icons:
        'Icons must come from `@phosphor-icons/react` (rule/phosphor-icons-only). Replace this import.',
    },
  },
  create(context) {
    return {
      ImportDeclaration({ source }) {
        if (otherIconLibraries.has(source.value)) {
          context.report({ node: source, messageId: 'icons' });
        }
      },
    };
  },
};
