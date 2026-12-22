// ESLint's own rules loaded as the oxlint JS plugin eslint-js, for rules oxlint lacks natively (no-restricted-syntax, no-dupe-args, no-octal, strict).
import { builtinRules } from 'eslint/use-at-your-own-risk';

export default { meta: { name: 'eslint-js' }, rules: Object.fromEntries(builtinRules) };
