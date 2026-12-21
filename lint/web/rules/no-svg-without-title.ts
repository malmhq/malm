// Port of Biome's noSvgWithoutTitle (oxlint JS plugin).
import { defineRule, type ESTree } from '@oxlint/plugins';
function attribute(node: ESTree.JSXOpeningElement, name: string) {
  return node.attributes.find(
    (a): a is ESTree.JSXAttribute =>
      a.type === 'JSXAttribute' && a.name.type === 'JSXIdentifier' && a.name.name === name,
  );
}

// Returns the attribute's static string value, true for a bare attribute, or undefined when unknown.
function staticValue(attr: ESTree.JSXAttribute) {
  if (!attr.value) {
    return true;
  }
  if (attr.value.type === 'Literal') {
    return String(attr.value.value);
  }
  if (attr.value.type === 'JSXExpressionContainer') {
    const { expression } = attr.value;
    if (expression.type === 'Literal') {
      return String(expression.value);
    }
    if (expression.type === 'TemplateLiteral' && expression.expressions.length === 0) {
      return expression.quasis[0]?.value.cooked;
    }
  }
  return undefined;
}

function hasTitle(element: ESTree.JSXElement) {
  const title = element.children.find(
    (c): c is ESTree.JSXElement =>
      c.type === 'JSXElement' &&
      c.openingElement.name.type === 'JSXIdentifier' &&
      c.openingElement.name.name === 'title',
  );
  return title !== undefined && title.children.length > 0;
}

export default defineRule({
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      missingTitle:
        'Alternative text title element cannot be empty. For accessibility purposes, SVGs should have an alternative text, provided via title element. If the svg element has role="img", you should add the aria-label or aria-labelledby attribute.',
    },
  },
  create(context) {
    return {
      JSXOpeningElement(node) {
        if (node.name.type !== 'JSXIdentifier' || node.name.name !== 'svg' || node.selfClosing) {
          return;
        }
        const hidden = attribute(node, 'aria-hidden');
        if (hidden && staticValue(hidden) !== 'false') {
          return;
        }
        if (node.parent.type === 'JSXElement' && hasTitle(node.parent)) {
          return;
        }
        const role = attribute(node, 'role');
        if (role) {
          const value = staticValue(role);
          const roles = typeof value === 'string' ? value.split(/\s+/u) : [];
          if (roles.includes('presentation') || roles.includes('none')) {
            return;
          }
          if (
            roles.includes('img') &&
            (attribute(node, 'aria-label') || attribute(node, 'aria-labelledby'))
          ) {
            return;
          }
        }
        context.report({ node, messageId: 'missingTitle' });
      },
    };
  },
});
