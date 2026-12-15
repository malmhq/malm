import { cliErrors } from '../../errors.ts';
import { createDiscoverabilityChecks, type GradeProbe } from './discoverability.ts';
import { htmlDetails, headerLinks } from './probing/html.ts';
import { isSuccess, request, type ProbeResult } from './probing/http.ts';
import { countGradeOutcomes } from './schema/core.schema.ts';
import { parseWebGradeReport, type WebGradeReport } from './schema/web-report.schema.ts';
import { createUsabilityChecks } from './usability.ts';

const USER_AGENT = 'malm-web-grade';
const BOT_USER_AGENT = 'GPTBot';
const DEFAULT_HEADERS = { accept: '*/*', 'user-agent': USER_AGENT };
const AGENT_RELATIONS = new Set(['ard', 'service-desc', 'api-catalog', 'mcp', 'agent-card']);

type PageDetails = ReturnType<typeof htmlDetails>;
type DeclaredLink = PageDetails['links'][number];

const relationsOf = (link: DeclaredLink): string[] => link.relation.split(/\s+/u);

const isMarkdownAlternate = (link: DeclaredLink): boolean =>
  relationsOf(link).includes('alternate') && link.type === 'text/markdown';

const isAgentResource = (link: DeclaredLink): boolean =>
  relationsOf(link).some((relation) => AGENT_RELATIONS.has(relation)) || isMarkdownAlternate(link);

/** Same-origin agent resources the page declares, with absolute URLs. */
const declaredLinks = (links: DeclaredLink[], finalUrl: string, origin: string): DeclaredLink[] =>
  links.filter(isAgentResource).flatMap((link) => {
    const url = new URL(link.url, finalUrl).toString();
    return new URL(url).origin === origin ? [{ ...link, url }] : [];
  });

function createSite(finalUrl: string, links: DeclaredLink[]) {
  const origin = new URL(finalUrl).origin;
  const declared = declaredLinks(links, finalUrl, origin);
  const resolve = (path: string): string => new URL(path, finalUrl).toString();
  const probe = (url: string, headers: Record<string, string> = DEFAULT_HEADERS) =>
    request(url, headers, origin);
  const declaredFor = (relations: string[]): string[] =>
    declared
      .filter((link) => relationsOf(link).some((relation) => relations.includes(relation)))
      .map((link) => link.url);
  const firstProbe = async (urls: string[]): Promise<GradeProbe> => {
    for (const url of urls) {
      const result = await probe(url);
      if (isSuccess(result)) {
        return { url, result };
      }
    }
    const url = urls[0];
    if (!url) {
      throw new TypeError('Expected a probe URL');
    }
    return { url, result: await probe(url) };
  };
  return { origin, finalUrl, declared, resolve, probe, declaredFor, firstProbe };
}

type Site = ReturnType<typeof createSite>;

async function probeDiscoverability(site: Site) {
  const { resolve, declared, declaredFor, firstProbe } = site;
  const robotsUrl = resolve('/robots.txt');
  const robots = await site.probe(robotsUrl);
  const ard = await firstProbe([...declaredFor(['ard']), resolve('/.well-known/ard.json')]);
  const guide = await firstProbe([
    resolve('/llms.txt'),
    ...declared.filter(isMarkdownAlternate).map((link) => link.url),
  ]);
  const pricing = await firstProbe([resolve('/pricing.md')]);
  const auth = await firstProbe([resolve('/auth.md')]);
  const openapi = await firstProbe([
    ...declaredFor(['service-desc']),
    resolve('/openapi.json'),
    resolve('/api/openapi.yaml'),
  ]);
  const catalog = await firstProbe([
    ...declaredFor(['api-catalog']),
    resolve('/.well-known/api-catalog'),
  ]);
  const mcp = await firstProbe([...declaredFor(['mcp']), resolve('/.well-known/mcp')]);
  const a2a = await firstProbe([
    ...declaredFor(['agent-card']),
    resolve('/.well-known/agent-card.json'),
  ]);
  return { robotsUrl, robots, ard, guide, pricing, auth, openapi, catalog, mcp, a2a };
}

async function probeUsability(site: Site) {
  const { probe, finalUrl } = site;
  const declaredResults = await Promise.all(
    site.declared.map(async (link) => ({ link, result: await probe(link.url) })),
  );
  const markdownNegotiation = await probe(finalUrl, {
    accept: 'text/markdown',
    'user-agent': USER_AGENT,
  });
  const botMarkdown = await probe(finalUrl, { accept: '*/*', 'user-agent': BOT_USER_AGENT });
  return { declaredResults, markdownNegotiation, botMarkdown };
}

/** Make a local, uncached HTTP-only grade of one Web page. */
export async function assessWeb(requestedUrl: string): Promise<WebGradeReport> {
  const startedAt = new Date().toISOString();
  const initial: ProbeResult = await request(requestedUrl, DEFAULT_HEADERS);
  if (!isSuccess(initial)) {
    throw cliErrors.invalidArguments(`Could not retrieve ${requestedUrl}`);
  }
  const finalUrl = initial.url;
  const details = htmlDetails(initial.body);
  const site = createSite(finalUrl, [...details.links, ...headerLinks(initial.linkHeader)]);
  const discoverability = createDiscoverabilityChecks({
    finalUrl,
    ...(await probeDiscoverability(site)),
  });
  const usability = createUsabilityChecks({
    initial,
    finalUrl,
    details,
    ...(await probeUsability(site)),
  });
  const categories = [
    {
      id: 'discoverability' as const,
      question: 'Can an agent find published machine-readable resources?',
      checks: discoverability,
    },
    {
      id: 'usability' as const,
      question: 'Can an agent retrieve and understand the page and resources it finds?',
      checks: usability,
    },
  ].map((category) => ({
    ...category,
    summary: countGradeOutcomes(category.checks.map(({ outcome }) => outcome)),
  }));
  return parseWebGradeReport({
    schema_version: '1.0.0',
    kind: 'web',
    grader: { name: 'malm', version: '0.0.0' },
    started_at: startedAt,
    completed_at: new Date().toISOString(),
    scope: {
      source: 'local-http',
      cache: 'none',
      rendering: 'http-response-only',
      crawling: 'none',
    },
    target: { requested_url: requestedUrl, final_url: finalUrl, origin: site.origin },
    summary: countGradeOutcomes(
      categories.flatMap(({ checks }) => checks.map(({ outcome }) => outcome)),
    ),
    categories,
  });
}
