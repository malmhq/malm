// Port of Biome's useReactAsyncServerFunction (oxlint JS plugin).
function hasUseServer(statements) {
  for (const s of statements) {
    if (s.type !== 'ExpressionStatement' || typeof s.directive !== 'string') {
      return false;
    }
    if (s.directive === 'use server') {
      return true;
    }
  }
  return false;
}

const FUNCTIONS = new Set(['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression']);

export default {
  meta: {
    type: 'problem',
    schema: [],
    messages: { notAsync: 'Server functions must be async functions.' },
  },
  create(context) {
    let fileIsServer = false;
    function check(fn) {
      if (fn && FUNCTIONS.has(fn.type) && !fn.async && !fn.generator) {
        context.report({ node: fn, messageId: 'notAsync' });
      }
    }
    return {
      Program(node) {
        fileIsServer = hasUseServer(node.body);
      },
      'FunctionDeclaration, FunctionExpression, ArrowFunctionExpression'(node) {
        if (node.body.type === 'BlockStatement' && hasUseServer(node.body.body)) {
          check(node);
        }
      },
      ExportNamedDeclaration(node) {
        if (!fileIsServer || !node.declaration) {
          return;
        }
        const { declaration } = node;
        if (declaration.type === 'FunctionDeclaration') {
          check(declaration);
        }
        if (declaration.type === 'VariableDeclaration') {
          for (const d of declaration.declarations) {
            check(d.init);
          }
        }
      },
      ExportDefaultDeclaration(node) {
        if (fileIsServer) {
          check(node.declaration);
        }
      },
    };
  },
};
