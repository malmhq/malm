import { StyleSheet, Text, View } from '@react-pdf/renderer';
import { Heading, rich } from '../parts.tsx';
import type { ReportData } from '../report-data.ts';
import { colors, size } from '../theme.ts';

const styles = StyleSheet.create({
  note: { color: colors.muted, marginTop: -8, marginBottom: 12 },
  first: { marginTop: 28, paddingBottom: 12 },
  next: { paddingBottom: 12, paddingTop: 12, borderTop: `1 solid ${colors.line}` },
  title: { fontSize: size.finding, fontWeight: 600 },
  observation: { marginTop: 3 },
  recommendation: { marginTop: 7, paddingLeft: 10, borderLeft: `2 solid ${colors.accent}` },
  recommendationTitle: { fontWeight: 500 },
  change: { color: colors.muted },
});

type Finding = ReportData['findings'][number];

const finding = ({ title, observation, recommendations }: Finding) => (
  <>
    <Text style={styles.title}>{rich(title)}</Text>
    <Text style={styles.observation}>{rich(observation)}</Text>
    {recommendations.map((recommendation, at) => (
      <View key={at} style={styles.recommendation}>
        <Text style={styles.recommendationTitle}>{rich(recommendation.title)}</Text>
        <Text style={styles.change}>{rich(recommendation.change)}</Text>
      </View>
    ))}
  </>
);

/** Each block is a direct child of the page, and the heading travels with the first finding. */
export const findings = (data: ReportData) =>
  data.findings.length === 0 ? null : (
    <>
      {data.findings.map((entry, index) =>
        index === 0 ? (
          <View key={index} wrap={false} style={styles.first}>
            <Heading>What we found</Heading>
            {data.findingsNote ? <Text style={styles.note}>{data.findingsNote}</Text> : null}
            {finding(entry)}
          </View>
        ) : (
          <View key={index} wrap={false} style={styles.next}>
            {finding(entry)}
          </View>
        ),
      )}
    </>
  );
