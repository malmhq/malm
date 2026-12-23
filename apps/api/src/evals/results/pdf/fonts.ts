import { Font } from '@react-pdf/renderer';
import { fileURLToPath } from 'node:url';
import type { ReportData } from './report-data.ts';
import { subsets, textFonts, weights } from './theme.ts';

/** A word longer than this may break anywhere, so it never runs off the page. */
const longWord = 28;

const file = (name: string) => fileURLToPath(import.meta.resolve(`@fontsource/${name}`));

export const registerFonts = () => {
  for (const subset of subsets) {
    Font.register({
      family: `inter-${subset}`,
      fonts: weights.map((fontWeight) => ({
        src: file(`inter/files/inter-${subset}-${String(fontWeight)}-normal.woff`),
        fontWeight,
      })),
    });
  }
  Font.register({
    family: 'box',
    fonts: weights.map((fontWeight) => ({
      src: file('noto-sans-symbols-2/files/noto-sans-symbols-2-symbols-400-normal.woff'),
      fontWeight,
    })),
  });
  Font.register({
    family: 'mono',
    src: file('geist-mono/files/geist-mono-latin-400-normal.woff'),
  });
  // Empty syllables between characters let a long word break without a hyphen.
  Font.registerHyphenationCallback((word) =>
    word.length > longWord ? Array.from(word).flatMap((character) => [character, '']) : [word],
  );
};

/** Whether the report can draw the character: Inter has it, or it is the □ itself. */
export const glyphCheck = async () => {
  const fonts = await Promise.all(
    textFonts.map(async (fontFamily) => {
      await Font.load({ fontFamily, fontWeight: 400 });
      return Font.getFont({ fontFamily, fontWeight: 400 }).data;
    }),
  );
  const box = '□'.codePointAt(0);
  return (codePoint: number) =>
    codePoint === box || fonts.some((font) => font?.hasGlyphForCodePoint(codePoint));
};

/** One string with every character no font can draw, and every control one, made printable. */
const cleaner = (has: (codePoint: number) => boolean) => {
  const drawable = (character: string) => has(character.codePointAt(0) ?? 0);
  return (value: string) => {
    // An accent or a joiner no font has is dropped, not boxed.
    const marked = value.replaceAll(/[\p{Cf}\p{Mn}]/gu, (mark) => (drawable(mark) ? mark : ''));
    return Array.from(marked.replaceAll(/[\s\p{Cc}]+/gu, ' '), (character) =>
      drawable(character) ? character : '□',
    ).join('');
  };
};

/** The report with only printable text. Link targets are not drawn, so they stay as they are. */
export const printable = (data: ReportData, has: (codePoint: number) => boolean): ReportData => {
  const clean = cleaner(has);
  return {
    ...data,
    title: clean(data.title),
    product: clean(data.product),
    findings: data.findings.map(({ title, observation, recommendations }) => ({
      title: clean(title),
      observation: clean(observation),
      recommendations: recommendations.map((entry) => ({
        title: clean(entry.title),
        change: clean(entry.change),
      })),
    })),
    columns: data.columns.map(({ name, model }) => ({ name, model: clean(model) })),
    rows: data.rows.map(({ scenario, cells }) => ({ scenario: clean(scenario), cells })),
    failures: data.failures.map(({ scenario, checks }) => ({
      scenario: clean(scenario),
      checks: checks.map(({ name, reasons }) => ({
        name: clean(name),
        reasons: reasons.map((reason) => ({
          ...reason,
          agent: clean(reason.agent),
          text: clean(reason.text),
        })),
      })),
    })),
    unjudged: data.unjudged.map((entry) => ({ ...entry, label: clean(entry.label) })),
  };
};
