// @eslint-community/eslint-plugin-eslint-comments, run by oxlint as a JS plugin.
// The plugin reports at column -1 so that ESLint cannot suppress the report with the directive itself;
// oxlint rejects negative columns, so the reports start at column 0 instead. The directive rules are on
// the no-restricted-disable list, so no directive can switch them off.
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
