import { SpanStatusCode, type Attributes, type SpanStatus } from '@opentelemetry/api';

/** A span at the last moment it can change. */
export type EndingSpan = {
  status: SpanStatus;
  setStatus: (status: SpanStatus) => unknown;
  events: { attributes?: Attributes }[];
};

const isFrame = (line: string) => /^ {4}at /u.test(line);

/**
 * An error text without the values of its query. Drizzle writes them after the statement, and
 * PostgreSQL quotes an invalid one. The statement and the stack frames stay.
 */
export const withoutValues = (text: string) => {
  const lines = text.split('\n');
  const end = lines.findLastIndex((line) => !isFrame(line)) + 1;
  const message = lines
    .slice(0, end)
    .join('\n')
    .replace(/\nparams: .*$/su, '')
    .replace(/(invalid input (?:syntax|value) for [^:]*): ".*$/su, '$1');
  return [message, ...lines.slice(end)].join('\n');
};

/** Removes query values from the error texts of a span, whichever library recorded them. */
export const removeQueryValues = (span: EndingSpan) => {
  const { code, message } = span.status;
  if (code === SpanStatusCode.ERROR && message) {
    span.setStatus({ code, message: withoutValues(message) });
  }
  for (const { attributes = {} } of span.events) {
    for (const name of ['exception.message', 'exception.stacktrace']) {
      const text = attributes[name];
      if (typeof text === 'string') {
        attributes[name] = withoutValues(text);
      }
    }
  }
};
