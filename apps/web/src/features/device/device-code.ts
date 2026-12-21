export const normalizeCode = (value: string) =>
  value.replaceAll(/[^a-zA-Z0-9]/gu, '').toUpperCase();
