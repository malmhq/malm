// ESLint's own rules, loaded as an oxlint JS plugin named eslint-js, for the few that oxlint has no
// native version of (no-restricted-syntax, no-dupe-args, no-octal, strict).
import { builtinRules } from 'eslint/use-at-your-own-risk';

export default { meta: { name: 'eslint-js' }, rules: Object.fromEntries(builtinRules) };
