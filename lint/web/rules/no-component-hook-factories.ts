// Web app rule (oxlint JS plugin). Port of Biome's noComponentHookFactories: components and hooks
// defined inside another function are new types on every call, so React drops their state.
import { defineRule, type ESTree } from '@oxlint/plugins';
const componentOrHook = /^(?:[A-Z]|use[A-Z0-9])/u;
type FunctionNode = ESTree.Function | ESTree.ArrowFunctionExpression;

const definedName = (node: FunctionNode) => {
  if (node.type === 'FunctionDeclaration') {
    return node.id?.name;
  }
  const { parent } = node;
  return parent?.type === 'VariableDeclarator' && parent.id.type === 'Identifier'
    ? parent.id.name
    : undefined;
};

// A higher-order component takes a component, so the factory itself is the intended pattern.
const takesComponent = (node: FunctionNode) =>
  node.params.some((param) => param.type === 'Identifier' && /^[A-Z]/u.test(param.name));

const enclosingFactory = (node: FunctionNode) => {
  for (let current: ESTree.Node | null = node.parent; current; current = current.parent) {
    if (
      current.type === 'FunctionDeclaration' ||
      current.type === 'FunctionExpression' ||
      current.type === 'ArrowFunctionExpression'
    ) {
      const name = definedName(current);
      return name !== undefined && componentOrHook.test(name) ? undefined : current;
    }
  }
  return undefined;
};

export default defineRule({
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      factory:
        'Define the component or hook `{{name}}` at module level, not inside another function: React treats each call as a new type and drops its state.',
    },
  },
  create(context) {
    const check = (node: FunctionNode) => {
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
});
