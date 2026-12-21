// Port of Biome's noRedundantUseStrict (oxlint JS plugin).
const FUNCTIONS = new Set(['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression']);

function prologue(statements) {
  const directives = [];
  for (const s of statements) {
    if (s.type !== 'ExpressionStatement' || typeof s.directive !== 'string') {
      break;
    }
    directives.push(s);
  }
  return directives;
}

export default {
  meta: {
    type: 'suggestion',
    schema: [],
    messages: { redundant: 'Redundant use strict directive.' },
  },
  create(context) {
    // shortcut: only `.cjs` counts as a script; a `.js` file under `"type": "commonjs"` is treated as a module.
    const isScript = context.filename.endsWith('.cjs');
    const strictBodies = new Set();
    function check(body, owner, inheritedStrict) {
      let strict = inheritedStrict;
      for (const s of prologue(body)) {
        if (s.directive !== 'use strict') {
          continue;
        }
        if (strict) {
          context.report({ node: s, messageId: 'redundant' });
        }
        strict = true;
      }
      if (strict) {
        strictBodies.add(owner);
      }
    }
    function outerStrict(node) {
      if (!isScript) {
        return true;
      }
      for (let parent = node.parent; parent; parent = parent.parent) {
        if (strictBodies.has(parent) || parent.type === 'ClassBody') {
          return true;
        }
      }
      return false;
    }
    return {
      Program(node) {
        check(node.body, node, !isScript);
      },
      ':function'(node) {
        if (FUNCTIONS.has(node.type) && node.body.type === 'BlockStatement') {
          check(node.body.body, node, outerStrict(node));
        }
      },
    };
  },
};
