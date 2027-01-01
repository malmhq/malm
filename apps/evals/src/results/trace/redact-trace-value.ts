import { parseJson, runtimeValueSchema, type JsonValue, type RuntimeValue } from '@malm/contracts';
import {
  createDiagnosticRedactor,
  keepsReference,
  sensitiveKeyPattern,
} from '../../evidence/utils/diagnostic-redactor.ts';
import { EVALUATION_REDACTION_TEXT } from '../../evidence/redaction.constants.ts';

export const createTraceValueRedactor = (secrets: string[]) => {
  const redactString = createDiagnosticRedactor(secrets);

  const redactEntry = (key: string, item: JsonValue): JsonValue => {
    if (keepsReference(key, item, redactString)) {
      return item;
    }
    return sensitiveKeyPattern.test(key) ? EVALUATION_REDACTION_TEXT : redactValue(item);
  };
  const redactValue = (value: JsonValue): JsonValue => {
    if (typeof value === 'string') {
      return redactString(value);
    }
    if (Array.isArray(value)) {
      return value.map(redactValue);
    }
    return value !== null && typeof value === 'object'
      ? Object.fromEntries(
          Object.entries(value).map(([key, item]) => [key, redactEntry(key, item)]),
        )
      : value;
  };

  return (value: RuntimeValue): string => {
    const parsed = runtimeValueSchema.parse(value);
    if (typeof parsed === 'string') {
      return redactString(parsed);
    }
    const text = JSON.stringify(parsed);
    // `JSON.stringify(undefined)` is undefined whatever its type says.
    return typeof text === 'string' ? JSON.stringify(redactValue(parseJson(text)), null, 2) : text;
  };
};
