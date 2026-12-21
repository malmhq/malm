// Port of Biome's noRedundantDefaultExport (oxlint JS plugin).
function declaredNames(declaration) {
  if (declaration.type === 'VariableDeclaration') {
    return declaration.declarations.flatMap((d) => (d.id.type === 'Identifier' ? [d.id.name] : []));
  }
  return declaration.id ? [declaration.id.name] : [];
}

export default {
  meta: {
    type: 'suggestion',
    schema: [],
    messages: { redundant: 'Default export exports the same symbol as a named export.' },
  },
  create(context) {
    const named = new Set();
    const defaults = [];
    return {
      ExportNamedDeclaration(node) {
        if (node.source) {
          return;
        }
        if (node.declaration) {
          for (const name of declaredNames(node.declaration)) {
            named.add(name);
          }
        }
        for (const s of node.specifiers) {
          if (s.local.type === 'Identifier') {
            named.add(s.local.name);
          }
        }
      },
      ExportDefaultDeclaration(node) {
        if (node.declaration.type === 'Identifier') {
          defaults.push(node);
        }
      },
      'Program:exit'() {
        for (const node of defaults) {
          if (named.has(node.declaration.name)) {
            context.report({ node, messageId: 'redundant' });
          }
        }
      },
    };
  },
};
