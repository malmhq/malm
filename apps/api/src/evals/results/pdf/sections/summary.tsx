import { StyleSheet, Text, View } from '@react-pdf/renderer';
import { Logo } from '../parts.tsx';
import type { ReportData } from '../report-data.ts';
import { colors, page, size } from '../theme.ts';

const styles = StyleSheet.create({
  title: { fontSize: size.title, fontWeight: 600, marginTop: 20, lineHeight: 1.3 },
  date: { color: colors.muted, marginTop: 6 },
  line: { flexDirection: 'row', gap: 16, marginTop: 3, color: colors.muted },
  stats: { flexDirection: 'row', gap: 10, marginTop: 20 },
  card: { flex: 1, backgroundColor: colors.card, borderRadius: page.radius, padding: 12 },
  label: { color: colors.muted, fontSize: size.meta },
  value: { fontSize: size.stat, fontWeight: 600, marginTop: 4 },
  word: { fontSize: size.scenario, fontWeight: 600, marginTop: 10 },
});

export const summary = (data: ReportData) => (
  <View>
    <Logo />
    <Text style={styles.title}>{data.title}</Text>
    <Text style={styles.date}>{data.date}</Text>
    <View style={styles.line}>
      <Text>{data.product}</Text>
      <Text>{data.agents}</Text>
    </View>
    <View style={styles.stats}>
      {data.stats.map(({ label, value }) => (
        <View key={label} style={styles.card}>
          <Text style={styles.label}>{label}</Text>
          <Text style={value.length > 10 ? styles.word : styles.value}>{value}</Text>
        </View>
      ))}
    </View>
  </View>
);
