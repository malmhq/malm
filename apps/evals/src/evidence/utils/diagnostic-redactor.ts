import { parseJson, secretValueForms, type JsonValue } from '@malm/contracts';
import { planCredentials } from '@malm/eval-contracts';
import {
  credentialRules as defaultCredentialRules,
  stringAnonymize,
  type Rules,
} from '@visulima/redact';
import { EVALUATION_REDACTION_TEXT } from '../redaction.constants.ts';

const credentialName = '(?:token|password|secret|api[_-]?key|credential|private[_-]?key|[_-]pat)';
/** Everything before the value: `--flag `, or `name=`/`name:` with an optional shell `export`. */
const assignmentPrefix = `(?:\\bexport\\s+)?(?:--(?!secret\\s)[\\w-]*${credentialName}\\s+|(?!["']?secret["']\\s*:)(?:--|["']?)[\\w-]*${credentialName}["']?\\s*[:=]\\s*)`;
// The harness names two files in this folder in the OpenCode config as `{file:path}`.
const planLoginFolder = planCredentials['opencode-go-plan'].sandboxPath.replace(/[^/]+$/u, '');
// Case-sensitive: empty quotes, `...`, `<name>`, `$NAME` and a `{file:}` plan login path hold no
// credential; anything else may.
const placeholderValue = new RegExp(
  String.raw`^(["']?)(?:\.\.\.|<[\w.-]+>|\$[A-Z_][A-Z0-9_]*|\$\{[A-Z_][A-Z0-9_]*\}|\{file:${planLoginFolder}(?:api-key|workspace)\}|)\1${'`'}?$`,
  'u',
);

const redactAssignment = (match: string): string => {
  const prefix = new RegExp(`^${assignmentPrefix}`, 'iu').exec(match)?.[0] ?? '';
  if (placeholderValue.test(match.slice(prefix.length))) {
    return match;
  }
  // A shell export keeps its variable name, so a reader still knows what was set.
  return (/^export\s+[\w-]+=/u.exec(match)?.[0] ?? '') + EVALUATION_REDACTION_TEXT;
};

const credentialRules: Rules = [
  {
    key: 'oauth-token',
    pattern:
      /\b(?:eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+|sk-ant-oat\d+-[A-Za-z0-9_-]+)\b/gu,
    replacement: EVALUATION_REDACTION_TEXT,
  },
  ...defaultCredentialRules.map((rule) =>
    typeof rule === 'object' ? { ...rule, replacement: EVALUATION_REDACTION_TEXT } : rule,
  ),
  {
    key: 'credential-header',
    // In inline code the value ends at the closing backtick, so the sentence after it survives.
    pattern:
      /(?<=`)(?:authorization|proxy-authorization|cookie|set-cookie)\s*[:=]\s*[^`\r\n]+(?=`(?!\w))|\b(?:authorization|proxy-authorization|cookie|set-cookie)\s*[:=]\s*[^\r\n]+/giu,
    replacement: EVALUATION_REDACTION_TEXT,
  },
  {
    // A value follows `--flag ` or `name=`/`name:`; prose such as `my-api-key --use` is not one.
    // A `<placeholder>` such as `--secret <name>` names a value; it never holds one. `--secret NAME` and
    // eval.json `"secret": "NAME"` name a Malm secret, and an object after a key (`"API_KEY": {`) is structure.
    key: 'credential-assignment',
    pattern: new RegExp(
      `${assignmentPrefix}(?![{[])(?!<[\\w.-]+>(?=[\\s,;}\`'"]|$))(?:"(?:\\\\.|[^"\\\\])*"|'(?:\\\\.|[^'\\\\])*'|[^\\s,;}]+)`,
      'giu',
    ),
    replacement: redactAssignment,
  },
];

/** One rule decides which object keys hold credentials, wherever evidence is sanitized. */
export const sensitiveKeyPattern =
  /(?:token|password|secret|api.*key|credential|private.*key|[_-]pat)$|^(?:(?:proxy-)?authorization|(?:set-)?cookie|pat)$/iu;

/** Known values and common credential forms are removed before any diagnostic is persisted. */
export const createDiagnosticRedactor = (
  secrets: string[],
  mode: 'diagnostic' | 'evidence' | 'structured' = 'diagnostic',
) => {
  const rules =
    mode !== 'diagnostic'
      ? credentialRules.filter(
          (rule) => typeof rule !== 'object' || !['apikey', 'awskey', 'crypto'].includes(rule.key),
        )
      : credentialRules;
  const known = [...new Set(secrets.filter(Boolean).flatMap(secretValueForms))].sort(
    (a, b) => b.length - a.length,
  );
  const replaceKnown = (text: string): string => {
    for (const value of known) {
      text = text.split(value).join(EVALUATION_REDACTION_TEXT);
    }
    return text;
  };
  const sanitize = (value: JsonValue): JsonValue => {
    if (typeof value === 'string') {
      return stringAnonymize(replaceKnown(value), rules);
    }
    if (Array.isArray(value)) {
      return value.map(sanitize);
    }
    if (value !== null && typeof value === 'object') {
      return Object.fromEntries(
        Object.entries(value)
          .filter(([key]) => replaceKnown(key) === key)
          .map(([key, item]) => [
            key,
            sensitiveKeyPattern.test(key) ? EVALUATION_REDACTION_TEXT : sanitize(item),
          ]),
      );
    }
    return value;
  };
  return (text: string): string => {
    if (mode === 'structured') {
      try {
        return JSON.stringify(sanitize(parseJson(text)));
      } catch {
        // Malformed output remains diagnostic text, not an invented model response.
      }
    }
    return stringAnonymize(replaceKnown(text), rules);
  };
};
