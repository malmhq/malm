import { EvaluationError } from '../../../execution/errors.ts';
import { resultsErrors } from '../../errors.ts';
import { isJsonObject, parseJson, type RuntimeValue } from '@malm/contracts';
import {
  analystOutputSchema,
  analystResponseSchema,
  analysisPatternSchema,
  type AnalysisEvidence,
  type AnalysisFact,
} from '@malm/eval-contracts';
import { z } from 'zod';
import { analystReplySchema, type analysisPacketSchema } from './packet.schema.ts';
import { buildAnalysisFacts } from './facts.ts';
import { analysisHash } from '../settings.ts';

const unique = (values: string[], label: string) => {
  if (new Set(values).size !== values.length) {
    throw new EvaluationError(resultsErrors.duplicateLabel(label));
  }
};

type Catalog = { trial_ids: string[]; facts: AnalysisFact[]; evidence: AnalysisEvidence[] };
type Finding = z.infer<typeof analystOutputSchema>['findings'][number];

const genericTitle =
  /^(?:completion varies(?: between trials)?|results are mixed|some trials failed|performance varies)[.!]?$/iu;

const validateFindingEvidence = (finding: Finding, catalog: Catalog) => {
  const evidence = finding.evidence_ids.map((id) =>
    catalog.evidence.find((entry) => entry.id === id),
  );
  if (evidence.some((entry) => !entry || !finding.trial_ids.includes(entry.trial_id))) {
    throw new EvaluationError(resultsErrors.findingEvidenceOutOfScope());
  }
  if (evidence.every((entry) => entry?.kind === 'result')) {
    throw new EvaluationError(resultsErrors.outcomeOnlySummary());
  }
  if (!evidence.some((entry) => entry?.support === finding.support)) {
    throw new EvaluationError(resultsErrors.supportNotInEvidence());
  }
  return evidence;
};

const validateFindingFacts = (finding: Finding, catalog: Catalog) => {
  for (const id of finding.fact_ids) {
    const fact = catalog.facts.find((entry) => entry.id === id);
    if (!fact || JSON.stringify([...finding.trial_ids].sort()) !== JSON.stringify(fact.trial_ids)) {
      throw new EvaluationError(resultsErrors.findingFactScopeWrong());
    }
  }
};

const validateFinding = (finding: Finding, catalog: Catalog) => {
  if (genericTitle.test(finding.title.trim())) {
    throw new EvaluationError(resultsErrors.findingNotSpecific());
  }
  unique(finding.trial_ids, 'trial reference');
  unique(finding.evidence_ids, 'evidence reference');
  unique(finding.fact_ids, 'fact reference');
  if (finding.trial_ids.some((id) => !catalog.trial_ids.includes(id))) {
    throw new EvaluationError(resultsErrors.findingUnknownTrial());
  }
  const evidence = validateFindingEvidence(finding, catalog);
  validateFindingFacts(finding, catalog);
  if (finding.trial_ids.some((id) => !evidence.some((entry) => entry?.trial_id === id))) {
    throw new EvaluationError(resultsErrors.supportingTrialNeedsEvidence());
  }
};

/** Resolve every model reference against the frozen catalog; metrics are never model supplied. */
export const validateAnalysis = (value: RuntimeValue, catalog: Catalog) => {
  const output = analystOutputSchema.parse(value);
  unique(
    output.findings.map((finding) => finding.id),
    'finding ID',
  );
  unique(
    output.recommendations.map((recommendation) => recommendation.id),
    'recommendation ID',
  );
  for (const finding of output.findings) {
    validateFinding(finding, catalog);
  }
  for (const recommendation of output.recommendations) {
    unique(recommendation.finding_ids, 'finding reference');
    if (
      recommendation.finding_ids.some((id) => !output.findings.some((finding) => finding.id === id))
    ) {
      throw new EvaluationError(resultsErrors.recommendationUnknownFinding());
    }
  }
  return output;
};

/** A strict reply spells an omitted property as null; no analyst property means anything by it. */
const withoutNulls = (value: RuntimeValue) =>
  parseJson(JSON.stringify(value, (_key, item: unknown) => item ?? undefined));

const reasonOf = (error: unknown) => {
  if (error instanceof z.ZodError) {
    return error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join(', ');
  }
  if (error instanceof EvaluationError) {
    return error.message;
  }
  throw error;
};

const itemName = (value: RuntimeValue, index: number) =>
  isJsonObject(value) && typeof value['id'] === 'string'
    ? value['id'].slice(0, 160)
    : `#${String(index + 1)}`;

/** Keep each item that passes on its own, and note why every other one was left out. */
const keepValid = <T extends { id: string }>(
  kind: 'finding' | 'suggestion' | 'pattern',
  values: RuntimeValue[],
  { check, dropped }: { check: (value: RuntimeValue) => T; dropped: string[] },
) => {
  const kept = new Map<string, T>();
  for (const [index, value] of values.entries()) {
    try {
      const item = check(value);
      if (kept.has(item.id)) {
        throw new EvaluationError(resultsErrors.duplicateLabel(`${kind} ID`));
      }
      kept.set(item.id, item);
    } catch (error) {
      dropped.push(`${kind} ${itemName(value, index)}: ${reasonOf(error)}`);
    }
  }
  return [...kept.values()];
};

/** Code owns the trial and fact links, so whatever the analyst put there is replaced. */
const checkFinding = (value: RuntimeValue, catalog: Catalog): Finding => {
  const raw = analystResponseSchema.shape.findings.element.parse(
    isJsonObject(value) ? { ...value, trial_ids: [], fact_ids: [] } : value,
  );
  const evidenceIds = [...new Set(raw.evidence_ids)];
  const cited = catalog.evidence.filter((entry) => evidenceIds.includes(entry.id));
  if (cited.length !== evidenceIds.length) {
    throw new EvaluationError(resultsErrors.findingEvidenceMissing());
  }
  const finding = {
    ...raw,
    evidence_ids: evidenceIds,
    trial_ids: [...new Set(cited.map((entry) => entry.trial_id))],
  };
  validateFinding(finding, catalog);
  return finding;
};

const checkRecommendation = (value: RuntimeValue, findings: Finding[]) => {
  const recommendation = analystResponseSchema.shape.recommendations.element.parse(value);
  if (recommendation.finding_ids.some((id) => !findings.some((finding) => finding.id === id))) {
    throw new EvaluationError(resultsErrors.recommendationUnknownFinding());
  }
  return recommendation;
};

/** One bad item never costs the others; only a reply with no usable finding fails. */
const usableReply = (value: RuntimeValue, catalog: Catalog) => {
  const reply = analystReplySchema.parse(withoutNulls(value));
  const dropped: string[] = [];
  const findings = keepValid('finding', reply.findings, {
    check: (item) => checkFinding(item, catalog),
    dropped,
  });
  if (reply.findings.length && !findings.length) {
    throw new EvaluationError(resultsErrors.noUsableFinding(dropped.join('; ')));
  }
  const recommendations = keepValid('suggestion', reply.recommendations, {
    check: (item) => checkRecommendation(item, findings),
    dropped,
  });
  const patterns =
    reply.patterns &&
    keepValid('pattern', reply.patterns, {
      check: (item) => analysisPatternSchema.parse(item),
      dropped,
    });
  return { response: { findings, recommendations, ...(patterns ? { patterns } : {}) }, dropped };
};

/** The model selects evidence, while code owns every displayed linked-trial outcome count. */
export const finalizeAnalysis = (
  value: RuntimeValue,
  catalog: Pick<
    z.infer<typeof analysisPacketSchema>,
    'trial_ids' | 'facts' | 'evidence' | 'observations'
  >,
) => {
  const { response, dropped } = usableReply(value, catalog);
  const facts = [...catalog.facts];
  const findings = response.findings.map((finding) => {
    const selected = catalog.observations.filter((entry) =>
      finding.trial_ids.includes(entry.trial_id),
    );
    const linked = buildAnalysisFacts(selected)
      .filter((fact) => fact.id.startsWith('fact-0-') && fact.count > 0)
      .map((fact) => ({
        ...fact,
        id: `linked-${analysisHash(finding.id).slice(0, 12)}-${fact.outcome}`,
        label: fact.label.replace('All trials:', 'Linked evidence trials:'),
      }));
    facts.push(...linked);
    return { ...finding, fact_ids: linked.map((fact) => fact.id) };
  });
  const output = validateAnalysis({ ...response, findings }, { ...catalog, facts });
  return { output, facts, dropped };
};
