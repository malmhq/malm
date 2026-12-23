import { Link, Path, StyleSheet, Svg, Text, View } from '@react-pdf/renderer';
import type { Mark } from './report-data.ts';
import { colors, mono, page, size } from './theme.ts';

// Phosphor bold check, x and minus (MIT).
const markPaths = {
  passed:
    'M232.49,80.49l-128,128a12,12,0,0,1-17,0l-56-56a12,12,0,1,1,17-17L96,183,215.51,63.51a12,12,0,0,1,17,17Z',
  failed:
    'M208.49,191.51a12,12,0,0,1-17,17L128,145,64.49,208.49a12,12,0,0,1-17-17L111,128,47.51,64.49a12,12,0,0,1,17-17L128,111l63.51-63.52a12,12,0,0,1,17,17L145,128Z',
  none: 'M228,128a12,12,0,0,1-12,12H40a12,12,0,0,1,0-24H216A12,12,0,0,1,228,128Z',
};
const markColors = { passed: colors.passed, failed: colors.failed, none: colors.muted };

export const StatusMark = ({ mark, width = 9 }: { mark: Mark; width?: number }) => (
  <Svg width={width} height={width} viewBox="0 0 256 256">
    <Path d={markPaths[mark]} fill={markColors[mark]} />
  </Svg>
);

const logo = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  name: { fontSize: 14, fontWeight: 600 },
});

export const Logo = () => (
  <View style={logo.row}>
    <Svg width={16} height={16} viewBox="3 3 26 26">
      <Path
        fill={colors.accent}
        d="M3 9A6 6 0 0 1 9 3H23A6 6 0 0 1 29 9V14.4H22.2C20.2 14.4 19.6 15.2 20.1 16.5C20.6 17.8 20.1 21.4 16 21.4C11.9 21.4 11.4 17.8 11.9 16.5C12.4 15.2 11.8 14.4 9.8 14.4H3V9Z"
      />
      <Path
        fill={colors.text}
        d="M3 16.8H8.6C10.2 16.8 10.2 17.8 10.1 18.8C10 21.8 12.6 23.8 16 23.8C19.4 23.8 22 21.8 21.9 18.8C21.8 17.8 21.8 16.8 23.4 16.8H29V23A6 6 0 0 1 23 29H9A6 6 0 0 1 3 23V16.8Z"
      />
    </Svg>
    <Text style={logo.name}>malm</Text>
  </View>
);

const heading = StyleSheet.create({
  text: { fontSize: size.heading, fontWeight: 600, marginBottom: 12 },
});
export const Heading = ({ children }: { children: string }) => (
  <Text style={heading.text}>{children}</Text>
);

const codeStyles = StyleSheet.create({ code: { fontFamily: mono, fontSize: size.mono } });
const code = /(`[^`]+`|(?<![\w])'(?:malm|env|npx|bru|add) [^']*')/u;

/** Backticked text and quoted commands in the monospace font; everything else as written. */
export const rich = (text: string) =>
  text.split(code).map((part, index) =>
    index % 2 ? (
      <Text key={index} style={codeStyles.code}>
        {part.slice(1, -1)}
      </Text>
    ) : (
      part
    ),
  );

const link = StyleSheet.create({
  text: { color: colors.link, textDecoration: 'underline' },
});
export const ReadMore = ({ url }: { url: string }) => (
  <Link src={url} style={link.text}>
    Read more
  </Link>
);

// The library drops page-number text anchored with `bottom` once the page sets a line height.
const footer = StyleSheet.create({
  title: {
    position: 'absolute',
    top: page.footerTop,
    left: page.side,
    width: page.width - 2 * page.side - page.footerNumberWidth,
    maxLines: 1,
    textOverflow: 'ellipsis',
    fontSize: size.small,
    color: colors.muted,
  },
  number: {
    position: 'absolute',
    top: page.footerTop,
    right: page.side,
    width: page.footerNumberWidth,
    textAlign: 'right',
    fontSize: size.small,
    color: colors.muted,
  },
});

export const Footer = ({ title }: { title: string }) => (
  <>
    <Text fixed style={footer.title}>
      {title}
    </Text>
    <Text
      fixed
      style={footer.number}
      render={({ pageNumber, totalPages }) => `Page ${String(pageNumber)} of ${String(totalPages)}`}
    />
  </>
);
