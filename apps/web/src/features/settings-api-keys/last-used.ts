const relative = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
const units = [
  ['year', 31_536_000],
  ['month', 2_592_000],
  ['day', 86_400],
  ['hour', 3600],
  ['minute', 60],
] as const;

/** "Used 2 hours ago", "Used yesterday" or "Never used". */
export const lastUsed = (iso: string | null, now = Date.now()) => {
  if (iso === null) {
    return 'Never used';
  }
  const seconds = Math.max(0, (now - Date.parse(iso)) / 1000);
  const [unit, size] = units.find(([, length]) => seconds >= length) ?? [
    'second',
    Number.POSITIVE_INFINITY,
  ];
  return `Used ${relative.format(-Math.floor(seconds / size), unit)}`;
};
