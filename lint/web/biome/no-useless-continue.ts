// Port of Biome's noUselessContinue (oxlint JS plugin).
const LOOPS = new Set([
  'ForStatement',
  'ForInStatement',
  'ForOfStatement',
  'WhileStatement',
  'DoWhileStatement',
]);

function isUseless(node) {
  let current = node;
  for (let parent = node.parent; parent; current = parent, parent = parent.parent) {
    if (parent.type === 'BlockStatement') {
      if (parent.body.at(-1) !== current) {
        return false;
      }
    } else if (parent.type === 'IfStatement') {
      if (parent.test === current) {
        return false;
      }
    } else if (parent.type === 'TryStatement') {
      if (parent.finalizer === current) {
        return false;
      }
    } else if (LOOPS.has(parent.type)) {
      if (parent.body !== current) {
        return false;
      }
      if (!node.label) {
        return true;
      }
      return (
        parent.parent.type === 'LabeledStatement' && parent.parent.label.name === node.label.name
      );
    } else if (parent.type !== 'LabeledStatement' && parent.type !== 'CatchClause') {
      return false;
    }
  }
  return false;
}

export default {
  meta: {
    type: 'suggestion',
    schema: [],
    messages: { useless: 'Unnecessary continue statement' },
  },
  create(context) {
    return {
      ContinueStatement(node) {
        if (isUseless(node)) {
          context.report({ node, messageId: 'useless' });
        }
      },
    };
  },
};
