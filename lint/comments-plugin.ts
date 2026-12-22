// eslint-comments plugin as an oxlint JS plugin. It reports at column -1 so a directive cannot suppress it; oxlint rejects that, so reports start at column 0.
import plugin from '@eslint-community/eslint-plugin-eslint-comments';
import type { Context, Diagnostic, LineColumn } from '@oxlint/plugins';

const atLineStart = <Position extends LineColumn | null | undefined>(position: Position) =>
  position && position.column < 0 ? { ...position, column: 0 } : position;

const clampedReport = (descriptor: Diagnostic): Diagnostic =>
  descriptor.loc && 'start' in descriptor.loc
    ? {
        ...descriptor,
        loc: { start: atLineStart(descriptor.loc.start), end: atLineStart(descriptor.loc.end) },
      }
    : descriptor;

export default {
  meta: { name: '@eslint-community/eslint-comments' },
  rules: Object.fromEntries(
    Object.entries(plugin.rules).map(([name, rule]) => [
      name,
      {
        ...rule,
        create: (context: Context) =>
          rule.create(
            Object.create(context, {
              report: {
                value: (descriptor: Diagnostic) => context.report(clampedReport(descriptor)),
              },
            }),
          ),
      },
    ]),
  ),
};
