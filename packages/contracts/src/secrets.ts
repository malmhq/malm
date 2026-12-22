import { isJsonObject, parseJson, type JsonValue } from './serialization/canonical-json.ts';

const addJsonStrings = (secrets: Set<string>, parsed: JsonValue) => {
  const pending = [parsed];
  while (pending.length) {
    const item = pending.pop();
    if (typeof item === 'string' && item) {
      secrets.add(item);
    } else if (Array.isArray(item)) {
      pending.push(...item);
    } else if (item && typeof item === 'object') {
      pending.push(...Object.values(item));
    }
  }
};

/**
 * Credential files may be reformatted by tools, so also protect every non-empty string found in values
 * that parse as JSON.
 */
export const secretRedactionValues = (values: string[]) => {
  const secrets = new Set(values.filter(Boolean));
  for (const value of values) {
    let parsed: JsonValue;
    try {
      parsed = parseJson(value);
    } catch {
      continue;
    }
    addJsonStrings(secrets, parsed);
  }
  return [...secrets];
};

const planLoginFields = ['access_token', 'refresh_token', 'id_token', 'account_id'];

/**
 * Redacts a plan login's file, tokens and account id. Its labels such as `auth_mode: "chatgpt"` appear
 * in eval records, so skip `secretRedactionValues`.
 */
export const planLoginSecrets = (login: string) => {
  // An OpenCode login file is the credential, then an optional workspace id, one per line:
  // each line is covered on its own, so the bare token is redacted too.
  const secrets = new Set(
    [login.trim(), ...login.split('\n').map((line) => line.trim())].filter(Boolean),
  );
  try {
    const parsed = parseJson(login);
    const tokens = isJsonObject(parsed) ? parsed['tokens'] : undefined;
    const fields = isJsonObject(tokens) ? planLoginFields.map((name) => tokens[name]) : [];
    for (const value of fields) {
      if (typeof value === 'string' && value) {
        secrets.add(value);
      }
    }
  } catch {
    // A Claude login is a bare token, not JSON.
  }
  return [...secrets];
};
