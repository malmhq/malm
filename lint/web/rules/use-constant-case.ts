// Web app rule (oxlint JS plugin). Biome's useNamingConvention as apps/web configured it for
// constants files: module-level const names and object literal member names are CONSTANT_CASE.
const constantCase = /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)*$/u;

const declaredNames = (pattern) => {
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

export default {
  meta: {
    type: 'suggestion',
    schema: [],
    messages: { constantCase: 'This name should be in CONSTANT_CASE.' },
  },
  create(context) {
    const check = (node) => {
      const name = node.type === 'Literal' ? String(node.value) : node.name;
      if (!constantCase.test(name)) {
        context.report({ node, messageId: 'constantCase' });
      }
    };
    return {
      "Program > VariableDeclaration[kind='const'] > VariableDeclarator, Program > ExportNamedDeclaration > VariableDeclaration[kind='const'] > VariableDeclarator"(
        node,
      ) {
        declaredNames(node.id).forEach(check);
      },
      'ObjectExpression > Property'(node) {
        if (!node.computed && (node.key.type === 'Identifier' || node.key.type === 'Literal')) {
          check(node.key);
        }
      },
    };
  },
};
