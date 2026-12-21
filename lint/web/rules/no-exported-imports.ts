// Port of Biome's noExportedImports (oxlint JS plugin).
import { defineRule, type ESTree } from '@oxlint/plugins';
export default defineRule({
  meta: {
    type: 'suggestion',
    schema: [],
    messages: { exported: 'An import should not be exported. Use export from instead.' },
  },
  create(context) {
    const imported = new Map<string, ESTree.ImportDeclarationSpecifier>();
    const exported: string[] = [];
    return {
      ImportDeclaration(node) {
        for (const s of node.specifiers) {
          imported.set(s.local.name, s);
        }
      },
      ExportNamedDeclaration(node) {
        if (!node.source) {
          exported.push(
            ...node.specifiers.flatMap((s) =>
              s.local.type === 'Identifier' ? [s.local.name] : [],
            ),
          );
        }
      },
      'Program:exit'() {
        // Imports and these export specifiers both live in module scope, so a name match is the same binding.
        for (const name of new Set(exported)) {
          const specifier = imported.get(name);
          if (specifier) {
            context.report({ node: specifier, messageId: 'exported' });
          }
        }
      },
    };
  },
});
