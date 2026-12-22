// Port of Biome's noUselessContinue (oxlint JS plugin).
import { defineRule, type ESTree } from '@oxlint/plugins';
function isUseless(node: ESTree.ContinueStatement) {
  let current: ESTree.Node = node;
  for (
    let parent: ESTree.Node | null = node.parent;
    parent;
    current = parent, parent = parent.parent
  ) {
    if (parent.type === 'BlockStatement') {
      if (parent.body.at(-1) !== current) {
        return false;
      }
    } else if (parent.type === 'IfStatement') {
      // `current` is a child of `parent`, so this means it is the test.
      if (parent.consequent !== current && parent.alternate !== current) {
        return false;
      }
    } else if (parent.type === 'TryStatement') {
      if (parent.finalizer === current) {
        return false;
      }
    } else if (
      parent.type === 'ForStatement' ||
      parent.type === 'ForInStatement' ||
      parent.type === 'ForOfStatement' ||
      parent.type === 'WhileStatement' ||
      parent.type === 'DoWhileStatement'
    ) {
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

export default defineRule({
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
});
