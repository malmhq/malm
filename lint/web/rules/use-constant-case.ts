// Web app rule (oxlint JS plugin). Biome's useNamingConvention as apps/web configured it for
// constants files: module-level const names and object literal member names are CONSTANT_CASE.
import { defineRule, type ESTree } from '@oxlint/plugins';
const constantCase = /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)*$/u;

type Name =
  ESTree.BindingIdentifier | Extract<ESTree.PropertyKey, { type: 'Identifier' | 'Literal' }>;

const declaredNames = (
  pattern: ESTree.BindingPattern | ESTree.BindingRestElement | null,
): ESTree.BindingIdentifier[] => {
  switch (pattern?.type) {
    case 'Identifier':
      return [pattern];
    case 'AssignmentPattern':
      return declaredNames(pattern.left);
    case 'RestElement':
      return declaredNames(pattern.argument);
    case 'ArrayPattern':
      return pattern.elements.flatMap(declaredNames);
    case 'ObjectPattern':
      return pattern.properties.flatMap((property) =>
        declaredNames(property.type === 'RestElement' ? property : property.value),
      );
    default:
      return [];
  }
};

export default defineRule({
  meta: {
    type: 'suggestion',
    schema: [],
    messages: { constantCase: 'This name should be in CONSTANT_CASE.' },
  },
  create(context) {
    const check = (node: Name) => {
      const name = node.type === 'Literal' ? String(node.value) : node.name;
      if (!constantCase.test(name)) {
        context.report({ node, messageId: 'constantCase' });
      }
    };
    return {
      "Program > VariableDeclaration[kind='const'] > VariableDeclarator, Program > ExportNamedDeclaration > VariableDeclaration[kind='const'] > VariableDeclarator"(
        node: ESTree.VariableDeclarator,
      ) {
        declaredNames(node.id).forEach(check);
      },
      'ObjectExpression > Property'(node: ESTree.ObjectProperty | ESTree.ObjectMethodProperty) {
        const { key } = node;
        if (!node.computed && (key.type === 'Identifier' || key.type === 'Literal')) {
          check(key);
        }
      },
    };
  },
});
