import { EvaluationError } from '../../../execution/errors.ts';
import { resultsErrors } from '../../errors.ts';
import { parseJson, type RuntimeValue } from '@malm/contracts';
import {
  analystOutputSchema,
  analystResponseSchema,
  type AnalysisEvidence,
  type AnalysisFact,
} from '@malm/eval-contracts';
import type { z } from 'zod';
import type { analysisPacketSchema } from './packet.schema.ts';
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

type Response = z.infer<typeof analystResponseSchema>;

/** Leave out what names missing evidence or a missing finding; fail only when no finding is left. */
const withoutMissingReferences = (raw: Response, evidence: AnalysisEvidence[]) => {
  const findings = raw.findings.filter((finding) =>
    finding.evidence_ids.every((id) => evidence.some((entry) => entry.id === id)),
  );
  if (raw.findings.length && !findings.length) {
    throw new EvaluationError(resultsErrors.findingEvidenceMissing());
  }
  const recommendations = raw.recommendations.filter((recommendation) =>
    recommendation.finding_ids.every((id) => findings.some((finding) => finding.id === id)),
  );
  const dropped = [
    ...raw.findings.filter((item) => !findings.includes(item)).map((item) => `finding ${item.id}`),
    ...raw.recommendations
      .filter((item) => !recommendations.includes(item))
      .map((item) => `suggestion ${item.id}`),
  ];
  return { response: { ...raw, findings, recommendations }, dropped };
};

/** The model selects evidence, while code owns every displayed linked-trial outcome count. */
export const finalizeAnalysis = (
  value: RuntimeValue,
  catalog: Pick<
    z.infer<typeof analysisPacketSchema>,
    'trial_ids' | 'facts' | 'evidence' | 'observations'
  >,
) => {
  const known = withoutMissingReferences(
    analystResponseSchema.parse(withoutNulls(value)),
    catalog.evidence,
  );
  const response = validateAnalysis(
    {
      ...known.response,
      findings: known.response.findings.map((finding) => ({
        ...finding,
        trial_ids: [
          ...new Set(
            catalog.evidence
              .filter((entry) => finding.evidence_ids.includes(entry.id))
              .map((entry) => entry.trial_id),
          ),
        ],
      })),
    },
    catalog,
  );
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
  return { output, facts, dropped: known.dropped };
};
