// Project-specific lint rule (ESLint rule API, run by oxlint as a JS plugin).
import { defineRule, type ESTree } from '@oxlint/plugins';
export default defineRule({
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      validation:
        'Validate unknown or RuntimeValue input with an imported Zod schema instead of handwritten runtime checks.',
    },
  },
  create(context) {
    const isRuntimeValue = (type: ESTree.TSType | undefined) =>
      type?.type === 'TSUnknownKeyword' ||
      (type?.type === 'TSTypeReference' &&
        type.typeName.type === 'Identifier' &&
        type.typeName.name === 'RuntimeValue');
    const isUntrustedParameter = (node: ESTree.Node | undefined) => {
      if (node?.type !== 'Identifier') {
        return false;
      }
      let parent: ESTree.Node | null = node.parent;
      while (parent) {
        if (
          (parent.type === 'ArrowFunctionExpression' ||
            parent.type === 'FunctionDeclaration' ||
            parent.type === 'FunctionExpression') &&
          parent.params.some(
            (parameter) =>
              parameter.type === 'Identifier' &&
              parameter.name === node.name &&
              isRuntimeValue(parameter.typeAnnotation?.typeAnnotation),
          )
        ) {
          return true;
        }
        parent = parent.parent;
      }
      return false;
    };
    const reportIfUntrusted = (node: ESTree.Node | undefined) => {
      if (node && isUntrustedParameter(node)) {
        context.report({ node, messageId: 'validation' });
      }
    };

    return {
      UnaryExpression(node) {
        if (node.operator === 'typeof') {
          reportIfUntrusted(node.argument);
        }
      },
      BinaryExpression(node) {
        if (node.operator === 'in') {
          reportIfUntrusted(node.right);
        }
      },
      CallExpression(node) {
        if (
          node.callee.type === 'MemberExpression' &&
          node.callee.object.type === 'Identifier' &&
          node.callee.object.name === 'Array' &&
          node.callee.property.type === 'Identifier' &&
          node.callee.property.name === 'isArray'
        ) {
          reportIfUntrusted(node.arguments[0]);
        }
      },
    };
  },
});
