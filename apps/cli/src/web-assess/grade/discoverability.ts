import { parseJson, type JsonValue } from '@malm/contracts';
import type { z } from 'zod';

import { check } from './checks.ts';
import { declaredLinkEvidence, isSuccess, sourceFor, type ProbeResult } from './probing/http.ts';
import type { gradeProbeSchema, discoverabilityInputSchema } from './discoverability.schema.ts';
import type { WebGradeCheck } from './schema/web-checks.schema.ts';
import type { WebGradeEvidence } from './schema/web-evidence.schema.ts';

export type GradeProbe = z.infer<typeof gradeProbeSchema>;

type DiscoverabilityInput = z.infer<typeof discoverabilityInputSchema>;

function markdownLinks(markdown: string, baseUrl: string): string[] {
  return Array.from(markdown.matchAll(/\[[^\]]+\]\(([^)]+)\)/gu), (match) => {
    const target = match[1];
    return target ? new URL(target, baseUrl).toString() : baseUrl;
  });
}

function hasArdEntries(value: JsonValue): boolean {
  if (
    typeof value !== 'object' ||
    value === null ||
    Array.isArray(value) ||
    !('entries' in value)
  ) {
    return false;
  }
  return Array.isArray(value['entries']);
}

function hasValidArd(probe: GradeProbe): boolean {
  if (!isSuccess(probe.result)) {
    return false;
  }
  try {
    return hasArdEntries(parseJson(probe.result.body));
  } catch {
    return false;
  }
}

function robotsEvidence(
  robots: ProbeResult,
  finalUrl: string,
  robotsUrl: string,
): WebGradeEvidence[] {
  if (!isSuccess(robots)) {
    return [declaredLinkEvidence(finalUrl, robotsUrl, 'robots')];
  }
  return [
    'GPTBot',
    'OAI-SearchBot',
    'ChatGPT-User',
    'ClaudeBot',
    'Google-Extended',
    'PerplexityBot',
    'Applebot-Extended',
  ].map((crawler) => ({
    kind: 'robots-policy',
    summary: `${crawler} policy`,
    url: robots.url,
    crawler,
    directives: robots.body
      .split(/\r?\n/)
      .filter((line) => /^(allow|disallow):/iu.test(line.trim()))
      .map((line) => (line.trim().toLowerCase().startsWith('allow:') ? 'allow' : 'disallow')),
  }));
}

const passOr = (ok: boolean) => (ok ? 'pass' : 'advisory');

type ProbeSpec = {
  key: 'guide' | 'pricing' | 'auth' | 'openapi' | 'catalog' | 'mcp' | 'a2a';
  id: string;
  gradeCheck: string;
  why: string;
  fixSuggestion: string;
  relation: string;
};

const guideSpec: ProbeSpec = {
  key: 'guide',
  id: 'agent-guide',
  gradeCheck: 'Agent guide',
  why: 'Provides a Markdown guide for agents.',
  fixSuggestion: 'Publish /llms.txt or declare a Markdown alternate.',
  relation: 'agent guide',
};

const documentSpecs: ProbeSpec[] = [
  {
    key: 'pricing',
    id: 'pricing-documentation',
    gradeCheck: 'Pricing documentation',
    why: 'Provides machine-readable pricing documentation.',
    fixSuggestion: 'Publish /pricing.md.',
    relation: 'pricing',
  },
  {
    key: 'auth',
    id: 'authentication-documentation',
    gradeCheck: 'Authentication documentation',
    why: 'Provides machine-readable authentication documentation.',
    fixSuggestion: 'Publish /auth.md.',
    relation: 'authentication',
  },
  {
    key: 'openapi',
    id: 'openapi-specification',
    gradeCheck: 'API specification',
    why: 'Publishes an API specification at a conventional or declared location.',
    fixSuggestion: 'Publish OpenAPI at /openapi.json or declare it.',
    relation: 'OpenAPI',
  },
  {
    key: 'catalog',
    id: 'api-catalog',
    gradeCheck: 'API catalog',
    why: 'Publishes an API catalog.',
    fixSuggestion: 'Publish /.well-known/api-catalog.',
    relation: 'API catalog',
  },
  {
    key: 'mcp',
    id: 'mcp-discovery',
    gradeCheck: 'MCP discovery',
    why: 'Publishes an MCP discovery document.',
    fixSuggestion: 'Publish /.well-known/mcp.',
    relation: 'MCP discovery',
  },
  {
    key: 'a2a',
    id: 'a2a-discovery',
    gradeCheck: 'A2A discovery',
    why: 'Publishes an A2A agent card.',
    fixSuggestion: 'Publish /.well-known/agent-card.json.',
    relation: 'A2A discovery',
  },
];

function probeCheck(input: DiscoverabilityInput, spec: ProbeSpec): WebGradeCheck {
  const probe = input[spec.key];
  return check({
    id: spec.id,
    gradeCheck: spec.gradeCheck,
    outcome: passOr(isSuccess(probe.result)),
    why: spec.why,
    fixSuggestion: spec.fixSuggestion,
    evidence: [
      sourceFor(probe.result, {
        sourceUrl: input.finalUrl,
        targetUrl: probe.url,
        relation: spec.relation,
      }),
    ],
  });
}

function leadingChecks(input: DiscoverabilityInput): WebGradeCheck[] {
  const guide = input.guide;
  const guideLinked =
    isSuccess(guide.result) && markdownLinks(guide.result.body, guide.url).length > 0;
  return [
    check({
      id: 'robots-policy',
      gradeCheck: 'AI crawler policy',
      outcome: passOr(isSuccess(input.robots)),
      why: 'Publishes crawler directives for known agent user agents.',
      fixSuggestion: 'Publish /robots.txt with crawler directives.',
      evidence: robotsEvidence(input.robots, input.finalUrl, input.robotsUrl),
    }),
    check({
      id: 'ard-manifest',
      gradeCheck: 'ARD manifest',
      outcome: passOr(hasValidArd(input.ard)),
      why: 'Publishes a retrievable ARD manifest with entries.',
      fixSuggestion: 'Publish .well-known/ard.json or declare rel="ard".',
      evidence: [
        sourceFor(input.ard.result, {
          sourceUrl: input.finalUrl,
          targetUrl: input.ard.url,
          relation: 'ard',
        }),
      ],
    }),
    probeCheck(input, guideSpec),
    check({
      id: 'modular-agent-guide',
      gradeCheck: 'Modular agent guide',
      outcome: passOr(guideLinked),
      why: 'Links the agent guide to further machine-readable documents.',
      fixSuggestion: 'Link focused Markdown documents from the agent guide.',
      evidence: [
        sourceFor(guide.result, {
          sourceUrl: input.finalUrl,
          targetUrl: guide.url,
          relation: 'agent guide',
        }),
      ],
    }),
  ];
}

export function createDiscoverabilityChecks(input: DiscoverabilityInput): WebGradeCheck[] {
  return [...leadingChecks(input), ...documentSpecs.map((spec) => probeCheck(input, spec))];
}
