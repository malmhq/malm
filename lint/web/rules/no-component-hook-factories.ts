// Web app rule (oxlint JS plugin). Port of Biome's noComponentHookFactories: components and hooks
// defined inside another function are new types on every call, so React drops their state.
const componentOrHook = /^(?:[A-Z]|use[A-Z0-9])/u;
const functionTypes = new Set([
  'FunctionDeclaration',
  'FunctionExpression',
  'ArrowFunctionExpression',
]);

const definedName = (node) => {
  if (node.type === 'FunctionDeclaration') {
    return node.id?.name;
  }
  const { parent } = node;
  return parent?.type === 'VariableDeclarator' && parent.id.type === 'Identifier'
    ? parent.id.name
    : undefined;
};

// A higher-order component takes a component, so the factory itself is the intended pattern.
const takesComponent = (node) =>
  node.params.some((param) => param.type === 'Identifier' && /^[A-Z]/u.test(param.name));

const enclosingFactory = (node) => {
  for (let current = node.parent; current; current = current.parent) {
    if (functionTypes.has(current.type)) {
      const name = definedName(current);
      return name !== undefined && componentOrHook.test(name) ? undefined : current;
    }
  }
  return undefined;
};

export default {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      factory:
        'Define the component or hook `{{name}}` at module level, not inside another function: React treats each call as a new type and drops its state.',
    },
  },
  create(context) {
    const check = (node) => {
      const name = definedName(node);
      if (name === undefined || !componentOrHook.test(name)) {
        return;
      }
      const factory = enclosingFactory(node);
      if (factory !== undefined && !takesComponent(factory)) {
        context.report({ node, messageId: 'factory', data: { name } });
      }
    };
    return {
      FunctionDeclaration: check,
      FunctionExpression: check,
      ArrowFunctionExpression: check,
    };
  },
};
