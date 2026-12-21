// Port of Biome's noApproximativeNumericConstant (oxlint JS plugin).
const CONSTANTS = ['E', 'LN10', 'LN2', 'LOG10E', 'LOG2E', 'PI', 'SQRT1_2', 'SQRT2'];

function approximated(raw) {
  const match = /^\d*\.(\d{3,})$/u.exec(raw.replaceAll('_', ''));
  if (!match) {
    return undefined;
  }
  const value = Number(raw.replaceAll('_', ''));
  const scale = 10 ** match[1].length;
  return CONSTANTS.find((name) => {
    const scaled = Math[name] * scale;
    return (
      [Math.trunc(scaled), Math.round(scaled)].some((n) => n / scale === value) ||
      Math[name] === value
    );
  });
}

export default {
  meta: {
    type: 'suggestion',
    schema: [],
    messages: { approximate: 'Prefer constants from the standard library: Math.{{name}}.' },
  },
  create(context) {
    return {
      Literal(node) {
        if (typeof node.value !== 'number') {
          return;
        }
        const name = approximated(node.raw);
        if (name) {
          context.report({ node, messageId: 'approximate', data: { name } });
        }
      },
    };
  },
};
