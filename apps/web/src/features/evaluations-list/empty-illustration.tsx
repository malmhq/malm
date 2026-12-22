const shapes = [
  {
    className: 'fill-(--border)',
    d: 'M46.5 89.25C46.5 82.5 62.25 79.5 85.5 80.25C108.75 78 132.75 82.5 133.5 88.5C134.25 95.25 112.5 98.25 90.75 97.5C67.5 99 46.5 96 46.5 89.25Z',
  },
  {
    className: 'fill-(--border)',
    d: 'M121.383 42.2272L69.8479 32.2098C66.1885 31.4985 62.6453 33.8884 61.934 37.5478L54.7786 74.3588C54.0673 78.0182 56.4572 81.5614 60.1166 82.2728L111.652 92.2902C115.312 93.0016 118.855 90.6116 119.566 86.9522L126.721 50.1412C127.433 46.4818 125.043 42.9386 121.383 42.2272Z',
  },
  {
    className: 'fill-(--muted)',
    d: 'M109.341 28.8521L57.3522 36.1587C53.6605 36.6776 51.0884 40.0908 51.6073 43.7825L57.035 82.4029C57.5538 86.0945 60.9671 88.6666 64.6587 88.1478L116.648 80.8412C120.339 80.3224 122.912 76.9091 122.393 73.2175L116.965 34.597C116.446 30.9054 113.033 28.3333 109.341 28.8521Z',
  },
  {
    className: 'fill-(--muted) stroke-(--border)',
    height: 55.5,
    rx: 6.75,
    width: 66,
    x: 57,
    y: 27.75,
  },
  { className: 'fill-(--primary)', height: 11.25, rx: 3, width: 11.25, x: 66.75, y: 41.25 },
  {
    className: 'fill-(--primary-foreground)',
    d: 'M69 45.825c.45-.45 1.05-.45 1.5 0L72 47.325l3.375-3.375c.45-.45 1.125-.45 1.575 0 .45.45.45 1.125 0 1.575l-4.125 4.125c-.45.45-1.125.45-1.575 0L69 47.4c-.45-.45-.45-1.125 0-1.575Z',
  },
  { className: 'fill-(--border)', height: 3.75, rx: 1.875, width: 27, x: 83.25, y: 45 },
  { className: 'fill-(--muted)', height: 11.25, rx: 3, width: 11.25, x: 66.75, y: 60 },
  { className: 'fill-(--border)', height: 3.75, rx: 1.875, width: 20.25, x: 83.25, y: 63.75 },
  {
    className: 'fill-(--primary)',
    d: 'M134.25 32.25c1.125 5.325 2.175 6.375 7.5 7.5-5.325 1.125-6.375 2.175-7.5 7.5-1.125-5.325-2.175-6.375-7.5-7.5 5.325-1.125 6.375-2.175 7.5-7.5Z',
  },
] as const;

/** The Figma "Lo-fi/Empty illustration" spot drawing, filled from design tokens so it follows dark mode. */
export const EmptyIllustration = () => (
  <svg aria-hidden className="h-30 w-45" fill="none" viewBox="0 0 180 120">
    {shapes.map((shape) =>
      'd' in shape ? (
        <path className={shape.className} d={shape.d} key={shape.d} />
      ) : (
        <rect {...shape} key={`${shape.x}-${shape.y}`} />
      ),
    )}
  </svg>
);
