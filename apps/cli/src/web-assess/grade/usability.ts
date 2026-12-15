import { check } from './checks.ts';
import type { z } from 'zod';
import { hasMarkdown, httpEvidence, isSuccess, sourceFor } from './probing/http.ts';
import type { usabilityInputSchema } from './usability.schema.ts';
import type { WebGradeCheck } from './schema/web-checks.schema.ts';

type UsabilityInput = z.infer<typeof usabilityInputSchema>;

const passOr = (ok: boolean, otherwise: 'fail' | 'advisory') => (ok ? 'pass' : otherwise);

function pageChecks(input: UsabilityInput): WebGradeCheck[] {
  const html = input.initial.contentType?.toLowerCase().includes('text/html') ?? false;
  return [
    check({
      id: 'page-response',
      gradeCheck: 'Page response',
      outcome: passOr(html, 'fail'),
      why: 'The final URL returns HTML.',
      fixSuggestion: 'Return an HTML representation from the final URL.',
      evidence: [httpEvidence(input.initial, 'Final page response')],
    }),
    check({
      id: 'page-title',
      gradeCheck: 'Page title',
      outcome: passOr(Boolean(input.details.title), 'fail'),
      why: 'The final HTML has a meaningful title.',
      fixSuggestion: 'Add a meaningful <title> element.',
      evidence: [httpEvidence(input.initial, 'Final page HTML')],
    }),
    check({
      id: 'page-description',
      gradeCheck: 'Page description',
      outcome: passOr(Boolean(input.details.description), 'fail'),
      why: 'The final HTML has a meaningful description.',
      fixSuggestion: 'Add <meta name="description" content="…">.',
      evidence: [httpEvidence(input.initial, 'Final page HTML')],
    }),
  ];
}

function declaredResourceCheck(input: UsabilityInput): WebGradeCheck {
  const declared = input.declaredResults;
  const retrievable = declared.length > 0 && declared.every(({ result }) => isSuccess(result));
  return check({
    id: 'declared-resource-retrieval',
    gradeCheck: 'Declared resource retrieval',
    outcome: passOr(retrievable, 'advisory'),
    why: 'Directly declared agent resources can be retrieved.',
    fixSuggestion: 'Ensure declared resources return successful readable responses.',
    evidence:
      declared.length > 0
        ? declared.map(({ link, result }) =>
            sourceFor(result, {
              sourceUrl: input.finalUrl,
              targetUrl: link.url,
              relation: link.relation,
            }),
          )
        : [httpEvidence(input.initial, 'No declared resources')],
  });
}

function markdownChecks(input: UsabilityInput): WebGradeCheck[] {
  return [
    check({
      id: 'markdown-content-negotiation',
      gradeCheck: 'Markdown content negotiation',
      outcome: passOr(hasMarkdown(input.markdownNegotiation), 'advisory'),
      why: 'The page responds with Markdown when requested.',
      fixSuggestion: 'Offer text/markdown for agent requests when appropriate.',
      evidence: [
        sourceFor(input.markdownNegotiation, {
          sourceUrl: input.finalUrl,
          targetUrl: input.finalUrl,
          relation: 'Markdown negotiation',
        }),
      ],
    }),
    check({
      id: 'bot-markdown-delivery',
      gradeCheck: 'Bot Markdown delivery',
      outcome: passOr(hasMarkdown(input.botMarkdown), 'advisory'),
      why: 'The page responds with Markdown to an agent user agent.',
      fixSuggestion: 'Offer text/markdown to supported agent user agents when appropriate.',
      evidence: [
        sourceFor(input.botMarkdown, {
          sourceUrl: input.finalUrl,
          targetUrl: input.finalUrl,
          relation: 'Bot Markdown delivery',
        }),
      ],
    }),
  ];
}

export function createUsabilityChecks(input: UsabilityInput): WebGradeCheck[] {
  return [...pageChecks(input), declaredResourceCheck(input), ...markdownChecks(input)];
}
