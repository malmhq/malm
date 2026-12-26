import { EvaluationError } from '../../execution/errors.ts';
import { resultsErrors } from '../errors.ts';
import { readFile } from 'node:fs/promises';
import type { EvaluationResults } from '../read-results.ts';
import { escapeHtml as html, type ReportExecution } from './state/html-format.ts';
import { icon } from './icons.ts';
import { renderScenarioTable } from './components/render-scenario-table.ts';
import { renderDetailTemplates, type ReportOptions } from './report-details.ts';
import {
  criticalWarnings,
  renderCandidate,
  renderColumns,
  renderInterface,
  renderPagination,
  renderSummary,
  renderWarnings,
} from './report-parts.ts';
import { renderAnalysis } from './components/render-analysis.ts';
import { evaluationRuntimeFile, evaluationRuntimeProgram } from '../../runtime-file.ts';
import { secretValueForms, minimumRedactedKnownValueLength } from '@malm/contracts';

const assetPath = (name: string): string => evaluationRuntimeFile(`results/html/${name}`);

/** Known values the report replaces; a shorter value is recorded as a limitation instead. */
export const reportRedactionSecrets = (secrets: readonly string[]): string[] =>
  secrets.filter((secret) => secret.length >= minimumRedactedKnownValueLength);

/** Replace known credential values in report content, never in the page's assets. */
export const knownValueRedactor = (secrets: readonly string[]) => {
  const values = [
    ...new Set(
      reportRedactionSecrets(secrets).flatMap((secret) =>
        secretValueForms(secret).flatMap((form) => [form, html(form)]),
      ),
    ),
  ].sort((left, right) => right.length - left.length);
  return (text: string): string =>
    values.reduce((result, value) => result.replaceAll(value, '[REDACTED]'), text);
};

const logos = { codex: 'codex', claude: 'claude', opencode: 'opencode' };

const loadAssets = async (execution: ReportExecution) => {
  const [template, style, printStyle, script, viewsScript, logo, agentLogos] = await Promise.all([
    readFile(assetPath('template.html'), 'utf8'),
    readFile(assetPath('report.css'), 'utf8'),
    readFile(assetPath('report-print.css'), 'utf8'),
    evaluationRuntimeProgram('results/html/report'),
    evaluationRuntimeProgram('results/html/report-app/report-views'),
    readFile(assetPath('logo.svg'), 'utf8'),
    Promise.all(
      execution.agents.map((agent) =>
        readFile(assetPath(`logos/${logos[agent.harness]}.svg`), 'utf8'),
      ),
    ),
  ]);
  return { template, style, printStyle, script, viewsScript, logo, agentLogos };
};

const singleExecution = (results: EvaluationResults): ReportExecution => {
  if (results.executions.length !== 1 || results.selection.scenario || results.selection.trial) {
    throw new EvaluationError(resultsErrors.htmlNeedsCompleteExecution());
  }
  const [execution] = results.executions;
  if (!execution) {
    throw new EvaluationError(resultsErrors.noSavedExecution());
  }
  return execution;
};

/** Replace once: user content containing {{TOKENS}} is never interpreted as a template. */
const fillTemplate = (
  template: string,
  parts: Record<string, string>,
  redact: (text: string) => string,
): string =>
  template.replaceAll(/\{\{([A-Z]+)\}\}/gu, (placeholder, key: string) => {
    const value = parts[key];
    if (value === undefined) {
      return placeholder;
    }
    return key === 'STYLE' || key === 'SCRIPT' ? value : redact(value);
  });

/** Populate the original report design from saved facts only. No grading or live calls. */
export const renderHtmlReport = async (
  results: EvaluationResults,
  generatedAt: string,
  options: ReportOptions = {},
): Promise<string> => {
  const execution = singleExecution(results);
  const assets = await loadAssets(execution);
  const { agentLogos } = assets;
  const { rows, groups } = renderScenarioTable(execution);
  const analysis = renderAnalysis(execution, groups);
  const details = await renderDetailTemplates({ results, execution, agentLogos, options }, groups);
  const warnings = criticalWarnings(execution, options.secrets);
  const parts: Record<string, string> = {
    TITLE: html(`${execution.name} — ${execution.execution_id}`),
    GENERATED: html(generatedAt),
    CLOSE: icon('X'),
    MOON: icon('Moon'),
    DOWNLOAD: icon('DownloadSimple'),
    SEARCHICON: icon('MagnifyingGlass'),
    STATUSICON: icon(warnings.length || execution.summary.ungradable ? 'WarningCircle' : 'Info'),
    STYLE: `${assets.style}\n${assets.printStyle}`,
    SCRIPT: `${assets.script}\n${assets.viewsScript}`,
    LOGO: assets.logo.replace('<svg ', '<svg class="logo" aria-label="Malm" role="img" '),
    INTERFACE: renderInterface(execution),
    CANDIDATE: renderCandidate(execution),
    EXECUTIONSTATUS: html(`Execution ${execution.status}`),
    PRINTCONTEXT: `<p>Execution ${html(execution.status)}</p>${warnings.map((warning) => `<p class="notice">${html(warning)}</p>`).join('')}`,
    COLUMNS: renderColumns(execution, agentLogos),
    SCENARIOS: rows,
    REPORTTABS: analysis.tabs,
    TAKEAWAY: analysis.takeaway,
    ANALYSIS: analysis.panels,
    ANALYSISSOURCES: analysis.sources,
    SUMMARY: renderSummary(execution),
    WARNINGS: renderWarnings(execution, warnings),
    DETAILS: details.join(''),
    SEARCH:
      '<input id="search" type="search" placeholder="Search cases…" aria-label="Search cases" />',
    PAGINATION: renderPagination(execution),
    PDFDOWNLOAD: options.pdfAvailable
      ? '<a class="download-pdf" href="./report.pdf" download>Download PDF</a>'
      : '',
  };
  return fillTemplate(assets.template, parts, knownValueRedactor(options.secrets ?? []));
};
