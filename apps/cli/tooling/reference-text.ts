export const normalize = (value: string): string => value.replaceAll(/\s+/gu, ' ').trim();

/** Escape prose for MDX and Markdown table cells. */
export const mdxText = (value: string): string =>
  normalize(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('{', '&#123;')
    .replaceAll('}', '&#125;')
    .replaceAll('|', '\\|');

export const code = (value: string): string =>
  `\`${value.replaceAll('`', '\\`').replaceAll('|', '\\|')}\``;
