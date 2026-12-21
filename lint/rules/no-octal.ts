// Project-specific lint rule (ESLint rule API, run by oxlint as a JS plugin).
// ESLint's no-octal. oxlint's parser already rejects legacy octal literals in modules and strict code;
// this rule keeps the check for sloppy-mode scripts.
export default {
  meta: {
    type: 'suggestion',
    schema: [],
    messages: { noOctal: 'Octal literals should not be used.' },
  },
  create(context) {
    return {
      Literal(node) {
        if (typeof node.value === 'number' && /^0[0-9]/u.test(node.raw)) {
          context.report({ node, messageId: 'noOctal' });
        }
      },
    };
  },
};
