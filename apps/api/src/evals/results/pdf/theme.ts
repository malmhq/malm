// Every design value of the PDF. A redesign starts here.

/** Light values of the design system's tokens.css, as written there; a test keeps them equal. */
export const tokens = {
  '--foreground': 'oklch(28.094% 0 0)',
  '--muted-foreground': 'oklch(47.836% 0 0)',
  '--muted-subtle': 'oklch(95.1511% 0.006738 97.353914)',
  '--border': 'oklch(87.65% 0.0101 87.477)',
  '--primary': 'oklch(83.9% 0.076 245.2)',
  '--status-success': 'oklch(44.782456% 0.0942251 158.007324)',
  '--status-failure': 'oklch(53.746203% 0.1487782 30.268861)',
} as const;

const channel = (linear: number) => {
  const srgb = linear <= 0.003_130_8 ? 12.92 * linear : 1.055 * linear ** (1 / 2.4) - 0.055;
  return Math.round(Math.min(1, Math.max(0, srgb)) * 255)
    .toString(16)
    .padStart(2, '0');
};

/** The PDF library cannot read `oklch()`. */
export const hex = (value: string) => {
  const [lightness = 0, chroma = 0, hue = 0] = value.match(/[\d.]+/gu)?.map(Number) ?? [];
  const light = lightness / 100;
  const a = chroma * Math.cos((hue * Math.PI) / 180);
  const b = chroma * Math.sin((hue * Math.PI) / 180);
  const l = (light + 0.396_337_777_4 * a + 0.215_803_757_3 * b) ** 3;
  const m = (light - 0.105_561_345_8 * a - 0.063_854_172_8 * b) ** 3;
  const s = (light - 0.089_484_177_5 * a - 1.291_485_548 * b) ** 3;
  return `#${channel(4.076_741_662_1 * l - 3.307_711_591_3 * m + 0.230_969_929_2 * s)}${channel(-1.268_438_004_6 * l + 2.609_757_401_1 * m - 0.341_319_396_5 * s)}${channel(-0.004_196_086_3 * l - 0.703_418_614_7 * m + 1.707_614_701 * s)}`;
};

export const colors = {
  text: hex(tokens['--foreground']),
  muted: hex(tokens['--muted-foreground']),
  card: hex(tokens['--muted-subtle']),
  line: hex(tokens['--border']),
  accent: hex(tokens['--primary']),
  passed: hex(tokens['--status-success']),
  failed: hex(tokens['--status-failure']),
  link: '#1f5f99',
};

/** Inter's script subsets, tried in this order for each character. */
export const subsets = ['latin', 'latin-ext', 'cyrillic', 'greek', 'vietnamese'] as const;
export const weights = [400, 500, 600] as const;
const inter = subsets.map((subset) => `inter-${subset}`);
/** Inter has no □, the mark for a character it lacks; `box` is a font only for that. */
export const sans = [...inter, 'box'];
export const mono = ['mono', ...sans];
export const textFonts = inter;

/** Sizes are PDF points; the page is A4, 595 by 842. */
export const size = {
  small: 8.5,
  meta: 9.5,
  body: 10,
  mono: 9.2,
  check: 11,
  finding: 11.5,
  scenario: 13.5,
  heading: 15,
  stat: 19,
  title: 22,
};
export const page = {
  top: 44,
  bottom: 60,
  side: 48,
  footerTop: 805,
  footerNumberWidth: 100,
  width: 595,
  scenarioColumn: 190,
  radius: 6,
  lineHeight: 1.5,
};
