// Port of Biome's noExportedImports (oxlint JS plugin).
export default {
  meta: {
    type: 'suggestion',
    schema: [],
    messages: { exported: 'An import should not be exported. Use export from instead.' },
  },
  create(context) {
    const imported = new Map();
    const exported = [];
    return {
      ImportDeclaration(node) {
        for (const s of node.specifiers) {
          imported.set(s.local.name, s);
        }
      },
      ExportNamedDeclaration(node) {
        if (!node.source) {
          exported.push(...node.specifiers.map((s) => s.local.name));
        }
      },
      'Program:exit'() {
        // Imports and these export specifiers both live in module scope, so a name match is the same binding.
        for (const name of new Set(exported)) {
          if (imported.has(name)) {
            context.report({ node: imported.get(name), messageId: 'exported' });
          }
        }
      },
    };
  },
};
