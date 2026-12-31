// Project-specific lint rule (ESLint rule API, run by oxlint as a JS plugin).
import { defineRule, type ESTree } from '@oxlint/plugins';

/** Statements Drizzle's query builder cannot write: session settings, advisory locks and calls to database functions. */
const allowedSql =
  /^\s*(?:SET LOCAL\b|SELECT\s+(?:set_config|pg_\w+|malm\.\w+)\(|SELECT\s+[\w*,.\s]+\s+FROM\s+malm\.\w+\()/iu;

const nameOf = (node: ESTree.Expression | ESTree.Super | ESTree.PrivateIdentifier) => {
  if (node.type === 'Identifier') {
    return node.name;
  }
  return node.type === 'MemberExpression' && node.property.type === 'Identifier'
    ? node.property.name
    : undefined;
};

export default defineRule({
  meta: {
    type: 'problem',
    schema: [{ type: 'array', items: { type: 'string' } }],
    messages: {
      rawSql:
        'Write this query with Drizzle (select, insert, update, delete), so its tables, columns and types are checked. sql`…` is fine for one expression inside it. A changed file moves all of its raw queries.',
    },
  },
  create(context) {
    const [names] = context.options;
    const databaseNames = Array.isArray(names) ? names : [];
    return {
      CallExpression(node) {
        const { callee } = node;
        if (
          callee.type !== 'MemberExpression' ||
          nameOf(callee) !== 'execute' ||
          !databaseNames.includes(nameOf(callee.object) ?? '')
        ) {
          return;
        }
        const [query] = node.arguments;
        const text =
          query?.type === 'TaggedTemplateExpression' ? query.quasi.quasis[0]?.value.raw : undefined;
        if (!text || !allowedSql.test(text)) {
          context.report({ node, messageId: 'rawSql' });
        }
      },
    };
  },
});
