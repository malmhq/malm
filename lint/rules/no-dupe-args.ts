// Project-specific lint rule (ESLint rule API, run by oxlint as a JS plugin).
// ESLint's no-dupe-args. oxlint's parser already rejects duplicate parameters in modules and strict code;
// this rule keeps the check for sloppy-mode scripts.
const parameterNames = (pattern) => {
  switch (pattern.type) {
    case 'Identifier':
      return [pattern];
    case 'AssignmentPattern':
      return parameterNames(pattern.left);
    case 'RestElement':
      return parameterNames(pattern.argument);
    case 'ArrayPattern':
      return pattern.elements.flatMap((element) => (element ? parameterNames(element) : []));
    case 'ObjectPattern':
      return pattern.properties.flatMap((property) =>
        parameterNames(property.type === 'RestElement' ? property : property.value),
      );
    default:
      return [];
  }
};

const check = (context) => (node) => {
  const seen = new Set();
  for (const identifier of node.params.flatMap(parameterNames)) {
    if (seen.has(identifier.name)) {
      context.report({
        node: identifier,
        messageId: 'unexpected',
        data: { name: identifier.name },
      });
    }
    seen.add(identifier.name);
  }
};

export default {
  meta: {
    type: 'problem',
    schema: [],
    messages: { unexpected: "Duplicate param '{{name}}'." },
  },
  create(context) {
    return { FunctionDeclaration: check(context), FunctionExpression: check(context) };
  },
};
