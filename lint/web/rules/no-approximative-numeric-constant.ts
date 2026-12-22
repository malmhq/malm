// Port of Biome's noApproximativeNumericConstant (oxlint JS plugin).
import { defineRule } from '@oxlint/plugins';
const CONSTANTS = ['E', 'LN10', 'LN2', 'LOG10E', 'LOG2E', 'PI', 'SQRT1_2', 'SQRT2'] as const;

function approximated(raw: string) {
  const digits = /^\d*\.(\d{3,})$/u.exec(raw.replaceAll('_', ''))?.[1];
  if (!digits) {
    return undefined;
  }
  const value = Number(raw.replaceAll('_', ''));
  const scale = 10 ** digits.length;
  return CONSTANTS.find((name) => {
    const scaled = Math[name] * scale;
    return (
      [Math.trunc(scaled), Math.round(scaled)].some((n) => n / scale === value) ||
      Math[name] === value
    );
  });
}

export default defineRule({
  meta: {
    type: 'suggestion',
    schema: [],
    messages: { approximate: 'Prefer constants from the standard library: Math.{{name}}.' },
  },
  create(context) {
    return {
      Literal(node) {
        if (typeof node.value !== 'number' || node.raw === null) {
          return;
        }
        const name = approximated(node.raw);
        if (name) {
          context.report({ node, messageId: 'approximate', data: { name } });
        }
      },
    };
  },
});
