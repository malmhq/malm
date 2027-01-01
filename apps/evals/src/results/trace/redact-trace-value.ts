import { parseJson, runtimeValueSchema, type RuntimeValue } from '@malm/contracts';
import { createDiagnosticRedactor } from '../../evidence/utils/diagnostic-redactor.ts';
import { redactJson } from '../../evidence/utils/redact-json.ts';

export const createTraceValueRedactor = (secrets: string[]) => {
  const redactString = createDiagnosticRedactor(secrets);

  return (value: RuntimeValue): string => {
    const parsed = runtimeValueSchema.parse(value);
    if (typeof parsed === 'string') {
      return redactString(parsed);
    }
    const text = JSON.stringify(parsed);
    // `JSON.stringify(undefined)` is undefined whatever its type says.
    return typeof text === 'string'
      ? JSON.stringify(redactJson(parseJson(text), { text: redactString }), null, 2)
      : text;
  };
};
