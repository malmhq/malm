import { StyleSheet, Text, View } from '@react-pdf/renderer';
import { Heading, StatusMark } from '../parts.tsx';
import type { ReportData } from '../report-data.ts';
import { colors, page, size } from '../theme.ts';

const styles = StyleSheet.create({
  head: { flexDirection: 'row', borderBottom: `1 solid ${colors.text}`, paddingBottom: 8 },
  scenarioHead: { width: page.scenarioColumn, color: colors.muted, fontSize: size.meta },
  column: { flex: 1, paddingRight: 6 },
  agent: { fontWeight: 600 },
  model: { color: colors.muted, fontSize: size.small, marginTop: 2 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    borderBottom: `1 solid ${colors.line}`,
    minHeight: 29,
    paddingVertical: 6,
  },
  scenario: { width: page.scenarioColumn, paddingRight: 8 },
  cell: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 5 },
  failed: { color: colors.failed, fontWeight: 600 },
});

/** A provider-prefixed model breaks after the provider. */
const modelLines = (model: string) => model.split(/(?<=\/)/u);

export const grid = (data: ReportData) =>
  data.rows.length === 0 ? null : (
    <View>
      <Heading>Results</Heading>
      <View fixed style={styles.head}>
        <Text style={styles.scenarioHead}>Scenario</Text>
        {data.columns.map((column, index) => (
          <View key={index} style={styles.column}>
            <Text style={styles.agent}>{column.name}</Text>
            {modelLines(column.model).map((line, at) => (
              <Text key={at} style={styles.model}>
                {line}
              </Text>
            ))}
          </View>
        ))}
      </View>
      {data.rows.map((row) => (
        <View key={row.scenario} wrap={false} style={styles.row}>
          <Text style={styles.scenario}>{row.scenario}</Text>
          {row.cells.map(({ mark, text }, index) => (
            <View key={index} style={styles.cell}>
              <StatusMark mark={mark} />
              <Text style={mark === 'failed' ? styles.failed : {}}>{text}</Text>
            </View>
          ))}
        </View>
      ))}
    </View>
  );
