// Port of Biome's noThisInStatic (oxlint JS plugin).
function inStaticContext(node) {
  let child = node;
  for (let parent = node.parent; parent; child = parent, parent = parent.parent) {
    if (parent.type === 'StaticBlock') {
      return true;
    }
    if (parent.type === 'MethodDefinition' && child === parent.value) {
      return parent.static;
    }
    if (parent.type === 'PropertyDefinition') {
      return false;
    }
    if (parent.type === 'FunctionDeclaration' || parent.type === 'FunctionExpression') {
      if (parent.parent.type !== 'MethodDefinition') {
        return false;
      }
    }
    if (parent.type === 'ClassBody') {
      return false;
    }
  }
  return false;
}

export default {
  meta: {
    type: 'suggestion',
    schema: [],
    messages: { thisInStatic: 'Using {{keyword}} in a static context can be confusing.' },
  },
  create(context) {
    const check = (keyword) => (node) => {
      if (inStaticContext(node)) {
        context.report({ node, messageId: 'thisInStatic', data: { keyword } });
      }
    };
    return { ThisExpression: check('this'), Super: check('super') };
  },
};
