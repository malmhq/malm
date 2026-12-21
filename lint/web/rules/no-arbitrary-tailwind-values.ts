// Web app rule (oxlint JS plugin). Port of the Biome plugin no-arbitrary-tailwind-values.grit.
// Every visual value resolves through a design token. Arbitrary Tailwind values (text-[19px],
// rounded-[7px], bg-[#181818], duration-[350ms]) invent a value that exists nowhere else and drifts on
// the next edit. A class list whose only arbitrary values reference a custom property passes.
const arbitraryValue =
  /^["'`][^"'`]*\b(?:text|bg|border|rounded|p|px|py|pt|pb|pl|pr|m|mx|my|mt|mb|ml|mr|gap|w|h|size|min-w|min-h|max-w|max-h|top|right|bottom|left|inset|z|duration|delay|ease|leading|tracking|shadow|opacity|translate-x|translate-y|scale|rotate)-\[[^\]]+\][^"'`]*["'`]$/su;
const onlyCustomProperties = /^[^[]*\[(?:--|var\()[^\]]*\][^[]*$/su;

export default {
  meta: {
    type: 'suggestion',
    schema: [],
    messages: {
      arbitrary:
        'Arbitrary Tailwind value. Every visual value must resolve through a design token (rule/resolve-through-tokens). Add the token to packages/design-system/styles/globals.css instead.',
    },
  },
  create(context) {
    const check = (node) => {
      const text = context.sourceCode.getText(node);
      if (arbitraryValue.test(text) && !onlyCustomProperties.test(text)) {
        context.report({ node, messageId: 'arbitrary' });
      }
    };
    return {
      Literal: (node) => {
        if (typeof node.value === 'string') {
          check(node);
        }
      },
      TemplateLiteral: check,
    };
  },
};
