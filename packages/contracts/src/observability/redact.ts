/**
 * A known value this short appears in ordinary prose, so replacing it rewrites
 * content (and can damage a report page). Report artifacts skip it with a
 * recorded limitation and the publication guard treats it as too ordinary to
 * refuse publication.
 */
export const minimumRedactedKnownValueLength = 8;

/**
 * Every textual form a known credential value takes in captured evidence:
 * the value itself, its JSON and URL encodings, and its Base64 encodings.
 */
export const secretValueForms = (value: string): string[] => {
  const base64 = btoa(
    new TextEncoder()
      .encode(value)
      .reduce((binary, byte) => binary + String.fromCharCode(byte), ''),
  );
  return [
    value,
    JSON.stringify(value).slice(1, -1),
    encodeURIComponent(value),
    base64,
    base64.replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/u, ''),
  ];
};

/** Replace every form of each known secret, longest secret first; empty secrets are skipped. */
export const redactKnownValues = (
  value: string,
  secrets: Iterable<string>,
  placeholder: string,
): string => {
  let result = value;
  for (const secret of [...secrets].filter(Boolean).sort((a, b) => b.length - a.length)) {
    for (const form of secretValueForms(secret)) {
      result = result.replaceAll(form, placeholder);
    }
  }
  return result;
};

/**
 * Replace known secrets, Bearer tokens, and key=value-shaped credentials
 * (api_key=..., token: ..., etc.) in free text with a placeholder.
 */
export const redactSecrets = (value: string, secrets: readonly string[]): string => {
  const result = redactKnownValues(value, secrets, '[redacted]');
  return result
    .replaceAll(/Bearer\s+[^\s"']+/giu, 'Bearer [redacted]')
    .replaceAll(/(\b[a-z][a-z0-9+.-]*:\/\/)[^/\s@]+@/giu, '$1[redacted]@')
    .replaceAll(
      /((?:authorization|proxy-authorization|cookie|set-cookie)\s*[:=]\s*)[^\r\n]+/giu,
      '$1[redacted]',
    )
    .replaceAll(
      /((?:api[_-]?key|token|secret|password)["']?\s*[=:]\s*)(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[^\s,"']+)/giu,
      '$1[redacted]',
    );
};
