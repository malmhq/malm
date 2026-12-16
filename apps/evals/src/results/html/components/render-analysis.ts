import type { AnalysisEvidence, AnalystOutput, SavedAnalysis } from '@malm/eval-contracts';
import { escapeHtml as html, type ReportExecution } from '../state/html-format.ts';
import type { renderScenarioTable } from './render-scenario-table.ts';
import { icon } from '../icons.ts';

const support = {
  recorded_result: 'Recorded result',
  interaction: 'Trace evidence',
  agent_reported: 'Agent report (unverified)',
};
const outcome = {
  passed: 'pass',
  failed: 'fail',
  error: 'issue',
  not_graded: 'incomplete',
  ungradable: 'issue',
};
const outcomeLabel = {
  passed: 'Passed',
  failed: 'Failed',
  error: 'Errors',
  not_graded: 'Not graded',
  ungradable: 'Ungradable',
};

/** Show the exact cited span for a `…/chars/<n>` locator instead of the raw offset. */
const locatorLabel = (evidence: AnalysisEvidence) => {
  const match = /\/chars\/(\d+)$/u.exec(evidence.locator);
  if (!match) {
    return evidence.locator;
  }
  const start = Number(match[1]);
  return `${evidence.locator.slice(0, evidence.locator.length - match[0].length)} characters ${String(start)}–${String(start + evidence.excerpt.length)}`;
};

/** Trial, attempt, grade and the exact source/origin hashes that identify one citation. */
const citationIdentity = (evidence: AnalysisEvidence) =>
  `${html(evidence.origin?.trial_id ?? evidence.trial_id)}${evidence.origin ? ` / attempt ${String(evidence.origin.attempt)}` : ''}${evidence.grade_id ? ` / ${html(evidence.grade_id)}` : ''}`;

const citationHashes = (evidence: AnalysisEvidence) =>
  `Source SHA-256 <code>${html(evidence.source_sha256)}</code>${
    evidence.origin
      ? ` / checkpoint SHA-256 <code>${html(evidence.origin.checkpoint_sha256)}</code>`
      : ''
  }`;

type Groups = ReturnType<typeof renderScenarioTable>['groups'];
type Finding = AnalystOutput['findings'][number];
type Measurement = NonNullable<SavedAnalysis['measurements']>[number];

const evidenceButton = (evidence: AnalysisEvidence, groups: Groups): string => {
  const group = groups.find((entry) =>
    entry.trials.some((item) => item.trial.trial_id === evidence.trial_id),
  );
  // A bundle report has no trial groups, so its button opens the frozen template itself.
  if (group) {
    return `<button type="button" data-analysis-evidence="${html(evidence.id)}" data-detail="${html(group.id)}" data-open-attempt="${html(evidence.trial_id)}">View evidence</button>`;
  }
  if (groups.length === 0) {
    return `<button type="button" data-analysis-evidence="${html(evidence.id)}" data-open-attempt="${html(evidence.trial_id)}">View source</button>`;
  }
  return '<p>Trial detail unavailable.</p>';
};

const evidenceAction = (evidence: AnalysisEvidence, groups: Groups): string =>
  `<li><span>${html(evidence.kind)}: ${html(locatorLabel(evidence))}</span>
      <p class="analysis-meta">${citationIdentity(evidence)}</p>
      <p class="analysis-meta">${citationHashes(evidence)}</p>
      <pre>${html(evidence.excerpt)}</pre>
      ${evidence.truncated ? '<p>Source excerpt truncated; full-history claims are unsupported.</p>' : ''}
      ${evidenceButton(evidence, groups)}</li>`;

const citations = (entries: AnalysisEvidence[], context: string, groups: Groups): string =>
  `<details class="analysis-evidence"><summary>${icon('CaretDown')}Evidence <span class="analysis-meta">${String(entries.length)}</span></summary><div class="analysis-context">${context}<ul>${entries.map((entry) => evidenceAction(entry, groups)).join('')}</ul></div></details>`;

const hasFailure = (saved: SavedAnalysis, ids: string[]): boolean =>
  ids.some((id) =>
    saved.facts.some(
      (fact) =>
        fact.id === id && fact.count > 0 && (fact.outcome === 'failed' || fact.outcome === 'error'),
    ),
  );

const facts = (saved: SavedAnalysis, ids: string[]): string =>
  `<ul class="analysis-facts" aria-label="Linked trial outcomes">${ids
    .map((id) => {
      const fact = saved.facts.find((entry) => entry.id === id);
      return fact
        ? `<li class="analysis-fact" title="${html(fact.label)}"><strong class="${outcome[fact.outcome]}">${String(fact.count)}<span class="analysis-denominator">/${String(fact.total)}</span></strong> <span>${outcomeLabel[fact.outcome]}</span></li>`
        : '';
    })
    .join('')}</ul>`;

const proposal = (item: AnalystOutput['recommendations'][number]): string =>
  `<div class="analysis-next-step" id="recommendation-${html(item.id)}" tabindex="-1"><h4>${html(item.title)}</h4><p>${html(item.proposed_change)}</p><p><strong>How to test</strong> ${html(item.validation)}</p></div>`;

const proposalHeading = `<h3>${icon('ListBullets')}Hypothesis <span class="analysis-status">Untested</span></h3>`;

const measuresFinding = (item: Measurement, finding: Finding): boolean =>
  new Set(finding.measurement_ids).has(item.id) ||
  Boolean(item.pattern_id && finding.pattern_ids?.some((id) => item.pattern_id === id));

const measurementItem = (item: Measurement): string =>
  `<li><strong>${item.value === null ? 'Unavailable' : html(String(item.value))}${item.kind === 'pattern' ? ` / ${String(item.sample_size)} observed trials` : ''}</strong> ${html(item.label)}<span class="analysis-meta">${html(item.run_label)}. ${String(item.complete_trials)} complete traces, ${String(item.partial_trials)} partial, ${String(item.missing_trials)} missing.</span></li>`;

const measurements = (saved: SavedAnalysis, finding: Finding): string =>
  `<ul class="analysis-measurements">${(saved.measurements ?? [])
    .filter((item) => measuresFinding(item, finding))
    .map(measurementItem)
    .join('')}</ul>`;

const findingWarning = (saved: SavedAnalysis, finding: Finding): string | null => {
  if (finding.support === 'agent_reported') {
    return 'Unverified report';
  }
  const reported = finding.evidence_ids.some((id) =>
    saved.evidence.some((entry) => entry.id === id && entry.support === 'agent_reported'),
  );
  return reported ? 'Includes unverified agent reports' : null;
};

const findingContext = (saved: SavedAnalysis, finding: Finding): string =>
  `<p class="analysis-meta">${html(support[finding.support])} / Attribution: ${html(finding.attribution.replaceAll('_', ' '))}</p>${finding.limitations.map((limit) => `<p class="analysis-limitation">${html(limit)}</p>`).join('')}<ul>${finding.fact_ids
    .map((id) => saved.facts.find((fact) => fact.id === id))
    .flatMap((fact) => (fact ? [`<li>${html(fact.label)}</li>`] : []))
    .join('')}</ul>`;

const findingEvidence = (saved: SavedAnalysis, ids: string[]): AnalysisEvidence[] =>
  ids.flatMap((id) => {
    const evidence = saved.evidence.find((entry) => entry.id === id);
    return evidence ? [evidence] : [];
  });

const proposalSection = (recommendations: AnalystOutput['recommendations']): string =>
  `<section class="${recommendations.length ? 'analysis-proposal' : 'analysis-no-proposal'}" aria-label="Hypothesis">
            ${recommendations.length ? `${proposalHeading}${recommendations.map(proposal).join('')}` : '<h3>No change proposed</h3><p>No supported change suggested for this finding.</p>'}
          </section>`;

const observationSection = (saved: SavedAnalysis, finding: Finding): string => {
  const failed = hasFailure(saved, finding.fact_ids);
  const warning = findingWarning(saved, finding);
  return `<section class="analysis-observation${failed ? ' analysis-problem' : ''}" aria-label="What happened">
            <h3>${icon(failed ? 'WarningCircle' : 'Info')}What happened${warning ? `<span class="analysis-status">${warning}</span>` : ''}</h3>
            <p>${html(finding.observation)}</p><p class="analysis-impact">${html(finding.significance)}</p>
          </section>`;
};

const findingArticle = (saved: SavedAnalysis, finding: Finding, groups: Groups): string => {
  const recommendations =
    saved.output?.recommendations.filter((item) => new Set(item.finding_ids).has(finding.id)) ?? [];
  return `<article class="analysis-finding" id="finding-${html(finding.id)}" tabindex="-1">
        <h2>${html(finding.title)}</h2>
        <div class="analysis-pair">
          ${observationSection(saved, finding)}
          ${proposalSection(recommendations)}
        </div>
        ${finding.fact_ids.length ? `<div class="analysis-finding-footer"><span class="analysis-meta">Linked trials</span>${facts(saved, finding.fact_ids)}</div>` : ''}
        ${measurements(saved, finding)}
        ${citations(findingEvidence(saved, finding.evidence_ids), findingContext(saved, finding), groups)}
      </article>`;
};

const findingSection = (title: string, articles: string[]): string =>
  articles.length
    ? `<section class="analysis-group"><h2>${title}</h2>${articles.join('')}</section>`
    : '';

const renderInsights = (saved: SavedAnalysis | null, groups: Groups, state: string): string => {
  if (!saved?.output) {
    return state;
  }
  const { findings } = saved.output;
  if (!findings.length) {
    return '<section class="analysis-group"><h2>No findings</h2><p role="status">The analyst recorded no supported findings for the analyzed trials.</p></section>';
  }
  const articles = (reported: boolean) =>
    findings
      .filter((finding) => (finding.support === 'agent_reported') === reported)
      .map((finding) => findingArticle(saved, finding, groups));
  return `${findingSection('Supported findings', articles(false))}${findingSection('Agent feedback (unverified)', articles(true))}`;
};

const takeawayClass = (takeawayOutcome: string): string => {
  if (takeawayOutcome === 'passed') {
    return 'pass';
  }
  return takeawayOutcome === 'failed' ? 'fail' : 'issue';
};

const renderTabs = (): string =>
  `<nav class="report-tabs" role="tablist" aria-label="Report views">${['results', 'insights'].map((name, index) => `<button type="button" role="tab" id="report-tab-${name}" aria-controls="report-${name}" aria-selected="${String(index === 0)}" tabindex="${index === 0 ? '0' : '-1'}" data-report-tab="${name}">${name.charAt(0).toUpperCase() + name.slice(1)}</button>`).join('')}</nav>`;

const renderTakeaway = (
  takeaway: ReportExecution['takeaway'],
  saved: SavedAnalysis | null,
): string =>
  takeaway
    ? `<div class="report-takeaway"><p class="${takeawayClass(takeaway.outcome)}">${html(takeaway.text)}</p>${saved?.output?.findings.length ? '<button type="button" class="analysis-link" data-report-view="insights">See findings →</button>' : ''}</div>`
    : '';

const renderSources = (saved: SavedAnalysis | null): string =>
  saved
    ? saved.evidence
        .map(
          (entry) =>
            `<template id="analysis-source-${html(entry.id)}"><section class="analysis-source"><h3>${html(support[entry.support])}: ${html(locatorLabel(entry))}</h3><p class="analysis-meta">${citationIdentity(entry)}</p><p class="analysis-meta">${citationHashes(entry)}</p><pre>${html(entry.excerpt)}</pre>${entry.truncated ? '<p>Partial source excerpt.</p>' : ''}</section></template>`,
        )
        .join('')
    : '';

/**
 * Render saved synthesis and checked excerpts; no model or live service is involved.
 * The results report is rendered before its analysis runs, so `execution download` copies the
 * marked regions of the analysis report into it.
 */
export const renderAnalysis = (
  execution: Pick<ReportExecution, 'analysis' | 'execution_id' | 'takeaway'>,
  groups: Groups,
) => {
  const view = execution.analysis;
  const result = view?.status === 'ready' ? view.result : null;
  const state = `<p class="analysis-empty" role="status">${html(view?.reason ?? 'Analysis has not been run.')}</p>
    <p class="analysis-meta">The analysis starts by itself when a report is committed. Check it with <code>malm execution show ${html(execution.execution_id)}</code>.</p>`;
  const notice =
    view?.reason && result
      ? `<p class="analysis-notice" role="status">${html(view.reason)}</p>`
      : '';
  return {
    tabs: renderTabs(),
    takeaway: renderTakeaway(execution.takeaway, result),
    panels: `<!--analysis-panels--><section id="report-insights" class="analysis-panel" data-report-panel="insights" role="tabpanel" aria-labelledby="report-tab-insights" tabindex="0" hidden><h2 class="sr-only">Insights</h2>${notice}${renderInsights(result, groups, state)}</section><!--/analysis-panels-->`,
    sources: `<!--analysis-sources-->${renderSources(result)}<!--/analysis-sources-->`,
  };
};
