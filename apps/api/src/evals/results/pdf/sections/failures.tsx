import { StyleSheet, Text, View } from '@react-pdf/renderer';
import { Heading, ReadMore, StatusMark, rich } from '../parts.tsx';
import type { Reason, ReportData } from '../report-data.ts';
import { colors, size } from '../theme.ts';

const styles = StyleSheet.create({
  next: { marginTop: 24 },
  scenario: { borderTop: `1.5 solid ${colors.text}`, paddingTop: 10, marginBottom: 12 },
  scenarioName: { fontSize: size.scenario, fontWeight: 600 },
  nextCheck: { marginTop: 16 },
  check: { fontSize: size.check, fontWeight: 500 },
  reason: { marginTop: 8 },
  agent: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  agentName: { fontSize: size.meta, fontWeight: 600 },
  text: { marginTop: 3, marginLeft: 13, color: colors.muted },
  unjudged: { marginTop: 28 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 7,
    borderTop: `1 solid ${colors.line}`,
  },
  label: { flex: 1 },
  status: { color: colors.muted },
  note: { color: colors.muted, marginLeft: 15, marginBottom: 7 },
  link: { marginLeft: 6 },
});

const reason = ({ agent, text, url }: Reason) => (
  <>
    <View style={styles.agent}>
      <StatusMark mark="failed" width={8} />
      <Text style={styles.agentName}>{agent}</Text>
    </View>
    <Text style={styles.text}>
      {rich(text)}
      {text && url ? '  ' : null}
      {url ? <ReadMore url={url} /> : null}
    </Text>
  </>
);

const blockStyle = (index: number, at: number) => {
  if (at) {
    return styles.nextCheck;
  }
  return index ? styles.next : {};
};

/*
 * Every block is a direct child of the page: the library mislays a held block that is nested.
 * A reason is at most 1500 characters, so a block always fits on a page.
 */
const scenarioBlocks = ({ scenario, checks }: ReportData['failures'][number], index: number) =>
  checks.flatMap(({ name, reasons: [first, ...rest] }, at) => [
    // The headings travel with the first reason, so none is alone at the foot of a page.
    <View key={`${scenario}/${name}`} wrap={false} style={blockStyle(index, at)}>
      {index === 0 && at === 0 ? <Heading>Failures</Heading> : null}
      {at === 0 ? (
        <View style={styles.scenario}>
          <Text style={styles.scenarioName}>{scenario}</Text>
        </View>
      ) : null}
      {name ? <Text style={styles.check}>{name}</Text> : null}
      {first ? <View style={styles.reason}>{reason(first)}</View> : null}
    </View>,
    ...rest.map((entry, position) => (
      <View key={`${scenario}/${name}/${String(position)}`} wrap={false} style={styles.reason}>
        {reason(entry)}
      </View>
    )),
  ]);

const unjudgedRow = (entry: ReportData['unjudged'][number], index: number, after: boolean) => (
  <View key={entry.label} wrap={false} style={index === 0 && after ? styles.unjudged : {}}>
    {index === 0 ? <Heading>No verdict</Heading> : null}
    <View style={styles.row}>
      <StatusMark mark="none" />
      <Text style={styles.label}>{entry.label}</Text>
      <Text style={styles.status}>{entry.status}</Text>
      {entry.url ? (
        <View style={styles.link}>
          <ReadMore url={entry.url} />
        </View>
      ) : null}
    </View>
    {entry.note ? <Text style={styles.note}>{entry.note}</Text> : null}
  </View>
);

export const failures = (data: ReportData) =>
  data.failures.length === 0 && data.unjudged.length === 0 ? null : (
    <>
      {data.failures.flatMap(scenarioBlocks)}
      {data.unjudged.map((entry, index) => unjudgedRow(entry, index, data.failures.length > 0))}
    </>
  );
