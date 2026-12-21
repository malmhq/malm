// Port of Biome's useStaticResponseMethods (oxlint JS plugin).
import { defineRule, type ESTree } from '@oxlint/plugins';
const REDIRECT_STATUSES = new Set<unknown>([301, 302, 303, 307, 308]);

function isJsonStringify(node: ESTree.Argument) {
  if (node.type !== 'CallExpression') {
    return false;
  }
  const { callee } = node;
  return (
    node.arguments.length === 1 &&
    callee.type === 'MemberExpression' &&
    !callee.computed &&
    callee.object.type === 'Identifier' &&
    callee.object.name === 'JSON' &&
    callee.property.name === 'stringify'
  );
}

function propertyName(property: ESTree.ObjectPropertyKind) {
  if (property.type !== 'Property' || property.computed) {
    return undefined;
  }
  if (property.key.type === 'Identifier') {
    return property.key.name;
  }
  return property.key.type === 'Literal' ? property.key.value : undefined;
}

function isRedirect(body: ESTree.Argument, init: ESTree.Argument | undefined) {
  if (body.type !== 'Literal' || body.raw !== 'null' || init?.type !== 'ObjectExpression') {
    return false;
  }
  const props = new Map(
    init.properties.map((p): [unknown, ESTree.Node | undefined] => [
      propertyName(p),
      p.type === 'Property' ? p.value : undefined,
    ]),
  );
  if (props.size !== 2 || props.has(undefined)) {
    return false;
  }
  const status = props.get('status');
  const headers = props.get('headers');
  if (status?.type !== 'Literal' || !REDIRECT_STATUSES.has(status.value)) {
    return false;
  }
  if (headers?.type !== 'ObjectExpression' || headers.properties.length !== 1) {
    return false;
  }
  const [location] = headers.properties;
  if (
    location?.type !== 'Property' ||
    String(propertyName(location)).toLowerCase() !== 'location'
  ) {
    return false;
  }
  const url = location.value;
  return (
    url.type === 'Literal' &&
    typeof url.value === 'string' &&
    /^[a-z][a-z\d+.-]*:/iu.test(url.value)
  );
}

export default defineRule({
  meta: {
    type: 'suggestion',
    schema: [],
    messages: { staticMethod: 'Use Response.{{method}}() instead of new Response().' },
  },
  create(context) {
    return {
      NewExpression(node) {
        if (node.callee.type !== 'Identifier' || node.callee.name !== 'Response') {
          return;
        }
        const [body, init] = node.arguments;
        if (!body) {
          return;
        }
        if (isJsonStringify(body)) {
          context.report({ node, messageId: 'staticMethod', data: { method: 'json' } });
        } else if (isRedirect(body, init)) {
          context.report({ node, messageId: 'staticMethod', data: { method: 'redirect' } });
        }
      },
    };
  },
});
