import { isAbsolute, relative, resolve } from 'node:path';
export { interfaceCallCountObservationSchema } from './html-format.schema.ts';
export type { ReportExecution, ReportTrial } from './html-format.schema.ts';

export const escapeHtml = (value: string | number | boolean | null | undefined): string =>
  String(value ?? 'Unknown')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');

/** Evidence links are local paths inside this execution, never URLs supplied by agent output. */
export const evidenceLink = (directory: string, path: string, label = path): string => {
  const withinExecution = relative(directory, resolve(directory, path));
  if (
    isAbsolute(withinExecution) ||
    withinExecution === '..' ||
    withinExecution.startsWith('../')
  ) {
    return `${escapeHtml(label)} (outside this execution; link omitted)`;
  }
  const href = ['..', ...withinExecution.split('/')].map(encodeURIComponent).join('/');
  return `<a href="${escapeHtml(href)}">${escapeHtml(label)}</a>`;
};
