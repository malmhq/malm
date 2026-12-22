// Project-specific lint rule (ESLint rule API, run by oxlint as a JS plugin).
import { defineRule, type ESTree } from '@oxlint/plugins';
export default defineRule({
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      schema: 'Define Zod schemas in a .schema.ts file, then import the schema where it is used.',
    },
  },
  create(context) {
    const zodNamespaces = new Set<string>();
    const isZodCall = (node: ESTree.Node) =>
      node.type === 'CallExpression' &&
      node.callee.type === 'MemberExpression' &&
      !node.callee.computed &&
      node.callee.object.type === 'Identifier' &&
      zodNamespaces.has(node.callee.object.name) &&
      node.callee.property.type === 'Identifier' &&
      !['fromJSONSchema', 'toJSONSchema'].includes(node.callee.property.name);
    const hasZodCallAncestor = (node: ESTree.CallExpression) => {
      let parent: ESTree.Node | null = node.parent;
      while (parent) {
        if (isZodCall(parent)) {
          return true;
        }
        parent = parent.parent;
      }
      return false;
    };

    return {
      ImportDeclaration(node) {
        if (node.source.value !== 'zod') {
          return;
        }
        for (const specifier of node.specifiers) {
          if (
            (specifier.type === 'ImportNamespaceSpecifier' ||
              (specifier.type === 'ImportSpecifier' &&
                specifier.imported.type === 'Identifier' &&
                specifier.imported.name === 'z')) &&
            specifier.local.name
          ) {
            zodNamespaces.add(specifier.local.name);
          }
        }
      },
      CallExpression(node) {
        if (isZodCall(node) && !hasZodCallAncestor(node)) {
          context.report({ node, messageId: 'schema' });
        }
      },
    };
  },
});
