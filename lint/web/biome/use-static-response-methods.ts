// Port of Biome's useStaticResponseMethods (oxlint JS plugin).
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

function isJsonStringify(node) {
  const { callee } = node;
  return (
    node.type === 'CallExpression' &&
    node.arguments.length === 1 &&
    callee.type === 'MemberExpression' &&
    !callee.computed &&
    callee.object.type === 'Identifier' &&
    callee.object.name === 'JSON' &&
    callee.property.name === 'stringify'
  );
}

function propertyName(property) {
  if (property.type !== 'Property' || property.computed) {
    return undefined;
  }
  return property.key.type === 'Identifier' ? property.key.name : property.key.value;
}

function isRedirect(body, init) {
  if (body.type !== 'Literal' || body.raw !== 'null' || init?.type !== 'ObjectExpression') {
    return false;
  }
  const props = new Map(init.properties.map((p) => [propertyName(p), p.value]));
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
  if (String(propertyName(location)).toLowerCase() !== 'location') {
    return false;
  }
  const url = location.value;
  return (
    url.type === 'Literal' &&
    typeof url.value === 'string' &&
    /^[a-z][a-z\d+.-]*:/iu.test(url.value)
  );
}

export default {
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
};
