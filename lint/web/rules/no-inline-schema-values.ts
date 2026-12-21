// Web app rule (oxlint JS plugin). Port of the Biome plugin no-inline-schema-values.grit:
// schema.literal(...) and schema.enum(...) take named constants, not inline values.
const containsType = (node, types) => {
  if (!node || typeof node.type !== 'string') {
    return false;
  }
  if (types(node)) {
    return true;
  }
  return Object.entries(node).some(([key, value]) =>
    key === 'parent'
      ? false
      : Array.isArray(value)
        ? value.some((child) => containsType(child, types))
        : value !== null && typeof value === 'object' && containsType(value, types),
  );
};

const isLiteralValue = (node) =>
  node.type === 'Literal' || node.type === 'TemplateLiteral' || node.type === 'ArrayExpression';
const isCollection = (node) => node.type === 'ArrayExpression' || node.type === 'ObjectExpression';

export default {
  meta: {
    type: 'suggestion',
    schema: [],
    messages: {
      literal: 'Use a named constant for schema literal values.',
      enum: 'Use a named constant for schema enum values.',
    },
  },
  create(context) {
    return {
      CallExpression(node) {
        const {
          callee,
          arguments: [first],
        } = node;
        if (callee.type !== 'MemberExpression' || callee.computed || first === undefined) {
          return;
        }
        if (callee.property.name === 'literal' && containsType(first, isLiteralValue)) {
          context.report({ node: first, messageId: 'literal' });
        }
        if (callee.property.name === 'enum' && containsType(first, isCollection)) {
          context.report({ node: first, messageId: 'enum' });
        }
      },
    };
  },
};
