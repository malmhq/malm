import { Document, Page, StyleSheet, renderToBuffer } from '@react-pdf/renderer';
import { Fragment, type ReactElement } from 'react';
import { glyphCheck, printable, registerFonts } from './fonts.ts';
import { Footer } from './parts.tsx';
import { reportData, type ReportData, type ReportInput } from './report-data.ts';
import { failures } from './sections/failures.tsx';
import { findings } from './sections/findings.tsx';
import { grid } from './sections/grid.tsx';
import { summary } from './sections/summary.tsx';
import { colors, page, sans, size } from './theme.ts';

const styles = StyleSheet.create({
  page: {
    paddingTop: page.top,
    paddingBottom: page.bottom,
    paddingHorizontal: page.side,
    fontFamily: sans,
    fontSize: size.body,
    lineHeight: page.lineHeight,
    color: colors.text,
  },
});

/** The report's pages in order, each a list of sections. A section without data returns nothing. */
const pages: ((data: ReportData) => ReactElement | null)[][] = [
  [summary, findings],
  [grid],
  [failures],
];

const report = (data: ReportData) => (
  <Document title={data.title}>
    {pages.map((sections, index) => {
      const content = sections.flatMap((section, at) => {
        const element = section(data);
        return element ? [<Fragment key={at}>{element}</Fragment>] : [];
      });
      return content.length === 0 ? null : (
        <Page key={index} size="A4" style={styles.page}>
          {content}
          <Footer title={data.title} />
        </Page>
      );
    })}
  </Document>
);

registerFonts();

export const renderReport = async (input: ReportInput) => {
  const data = reportData(input);
  const has = await glyphCheck();
  return renderToBuffer(report(printable(data, has)));
};
