// Project-specific lint rule (ESLint rule API, run by oxlint as a JS plugin).
// oxlint honours both eslint-* and oxlint-* directive comments, but the eslint-comments rules only read
// eslint-* ones: an oxlint-* directive would skip require-description and no-restricted-disable.
export default {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      oxlintDirective:
        'Write an eslint-disable directive with a description instead of {{directive}}, so the directive rules can check it.',
    },
  },
  create(context) {
    return {
      Program() {
        for (const comment of context.sourceCode.getAllComments()) {
          const directive = /^\s*(oxlint-(?:disable|enable)(?:-next-line|-line)?)\b/u.exec(
            comment.value,
          )?.[1];
          if (directive !== undefined) {
            context.report({ loc: comment.loc, messageId: 'oxlintDirective', data: { directive } });
          }
        }
      },
    };
  },
};
