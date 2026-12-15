import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
import { docsConfigSchema, type NavigationNode } from './links.schema.ts';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const trackedFiles = execFileSync('git', ['ls-files', '-z'], {
  cwd: repoRoot,
  encoding: 'utf8',
})
  .split('\0')
  .filter((file) => file !== '');
const tracked = new Set(trackedFiles);
const trackedDirectories = new Set<string>();
for (const file of trackedFiles) {
  let directory = posix.dirname(file);
  while (directory !== '.' && !trackedDirectories.has(directory)) {
    trackedDirectories.add(directory);
    directory = posix.dirname(directory);
  }
}

const read = (file: string) => readFileSync(join(repoRoot, file), 'utf8');

// Fenced code can show example links that are not real targets.
const forEachUnfencedLine = (
  contents: string,
  visit: (line: string, lineNumber: number) => void,
) => {
  let openFence: string | null = null;
  contents.split('\n').forEach((line, index) => {
    const fence = /^\s*(`{3,}|~{3,})/u.exec(line)?.[1];
    if (fence !== undefined) {
      // A fence closes only on the same character, at least as long as the opening one.
      if (openFence === null) {
        openFence = fence;
      } else if (fence.startsWith(openFence)) {
        openFence = null;
      }
      return;
    }
    if (openFence === null) {
      visit(line, index + 1);
    }
  });
};

// Reference-style definitions (`[r]: path`) are not checked; the docs do not use them.
const linkTargets = (rawLine: string) => {
  const line = rawLine.replaceAll(/`[^`]*`/gu, '');
  const targets: string[] = [];
  for (const match of line.matchAll(/!?\[[^\]]*\]\(([^)]+)\)/gu)) {
    const target = match[1];
    if (target !== undefined) {
      targets.push(target);
    }
  }
  for (const match of line.matchAll(/\bhref=["']([^"']+)["']/gu)) {
    const target = match[1];
    if (target !== undefined) {
      targets.push(target);
    }
  }
  return targets;
};

const isNotFileTarget = (target: string) =>
  target === '' ||
  target.startsWith('#') ||
  target.startsWith('//') ||
  /^[a-zA-Z][a-zA-Z0-9+.-]*:/u.test(target);

const linkPath = (raw: string): string | null => {
  const trimmed = raw.trim();
  const unwrapped =
    trimmed.startsWith('<') && trimmed.endsWith('>') ? trimmed.slice(1, -1) : trimmed;
  const [target = ''] = unwrapped.split(/\s+/u);
  if (isNotFileTarget(target)) {
    return null;
  }
  const [beforeAnchor = ''] = target.split('#');
  const [withoutQuery = ''] = beforeAnchor.split('?');
  return withoutQuery === '' ? null : withoutQuery;
};

const pageCandidates = (page: string) => {
  // Mintlify serves docs/site/index.mdx at `/`.
  const clean = page.replace(/^\/+/u, '').replace(/\/+$/u, '') || 'index';
  return [
    `docs/site/${clean}.mdx`,
    `docs/site/${clean}.md`,
    `docs/site/${clean}/index.mdx`,
    `docs/site/${clean}/index.md`,
  ];
};

const rawDocsConfig: unknown = JSON.parse(read('docs/site/docs.json'));
const docsConfig = docsConfigSchema.parse(rawDocsConfig);
const redirects = docsConfig.redirects;
const redirectSources = new Set(
  redirects.map((redirect) => redirect.source.replace(/^\/+/u, '').replace(/\/+$/u, '')),
);

const navigationPages: string[] = [];
const collectNavigationPages = (node: NavigationNode) => {
  if (typeof node === 'string' || typeof node === 'boolean') {
    return;
  }
  if (Array.isArray(node)) {
    for (const item of node) {
      collectNavigationPages(item);
    }
    return;
  }
  for (const [key, value] of Object.entries(node)) {
    if (key === 'pages' && Array.isArray(value)) {
      navigationPages.push(...value.filter((page) => typeof page === 'string'));
    }
    collectNavigationPages(value);
  }
};
collectNavigationPages(docsConfig.navigation);

const siteFiles = trackedFiles.filter(
  (file) => file.startsWith('docs/site/') && /\.(?:md|mdx)$/u.test(file),
);

test('docs.json navigation and redirects resolve', () => {
  const broken: string[] = [];
  for (const page of navigationPages) {
    if (!pageCandidates(page).some((candidate) => tracked.has(candidate))) {
      broken.push(`docs/site/docs.json navigation -> ${page}`);
    }
  }
  for (const { source, destination } of redirects) {
    if (!pageCandidates(destination).some((candidate) => tracked.has(candidate))) {
      broken.push(`docs/site/docs.json redirect ${source} -> ${destination}`);
    }
  }
  expect(broken).toStrictEqual([]);
});

test('docs site markdown links resolve', () => {
  const broken: string[] = [];
  for (const file of siteFiles) {
    forEachUnfencedLine(read(file), (line, lineNumber) => {
      for (const raw of linkTargets(line)) {
        const target = linkPath(raw);
        if (target === null) {
          continue;
        }
        const base = target.startsWith('/') ? 'docs/site' : posix.dirname(file);
        const joined = posix.join(base, target.replace(/^\/+/u, ''));
        const clean = joined.replace(/\/+$/u, '');
        const sitePath = posix.relative('docs/site', clean);
        const resolves =
          redirectSources.has(sitePath) ||
          [clean, `${clean}.mdx`, `${clean}.md`, `${clean}/index.mdx`, `${clean}/index.md`].some(
            (candidate) => tracked.has(candidate),
          );
        if (!resolves) {
          broken.push(`${file}:${String(lineNumber)} -> ${raw.trim()}`);
        }
      }
    });
  }
  expect(broken).toStrictEqual([]);
});

// The export manifest is private and absent from the public export.
const excludeManifest = join(repoRoot, '.github/scripts/export-public.exclude');
const excludeManifestExists = existsSync(excludeManifest);
const excludedPaths = (excludeManifestExists ? readFileSync(excludeManifest, 'utf8') : '')
  .split('\n')
  .flatMap((line) => {
    const [beforeComment = ''] = line.split('#');
    const path = beforeComment.trim();
    return path === '' ? [] : [path];
  });
const isExcluded = (file: string) =>
  excludedPaths.some((path) => (path.endsWith('/') ? file.startsWith(path) : file === path));

// Generated at CLI build time and shipped inside the installed skill bundle.
const generatedSkillReferences = new Set([
  'apps/cli/skills/malm-eval-setup/references/eval-config.schema.json',
]);

const publicMarkdown = trackedFiles.filter(
  (file) =>
    file.endsWith('.md') &&
    !file.startsWith('docs/site/') &&
    !file.split('/').includes('node_modules') &&
    posix.basename(file) !== 'CHANGELOG.md' &&
    !isExcluded(file),
);

const isBrokenLink = (file: string, raw: string) => {
  const target = linkPath(raw);
  if (target === null || target.startsWith('/')) {
    return false;
  }
  const resolved = posix.normalize(posix.join(posix.dirname(file), target)).replace(/\/+$/u, '');
  if (generatedSkillReferences.has(resolved)) {
    return false;
  }
  const exists = tracked.has(resolved) || trackedDirectories.has(resolved) || resolved === '.';
  // The public export removes excluded paths, so a link to one breaks there.
  return !exists || isExcluded(resolved) || isExcluded(`${resolved}/`);
};

test('public repo markdown links resolve', () => {
  const broken: string[] = [];
  for (const file of publicMarkdown) {
    forEachUnfencedLine(read(file), (line, lineNumber) => {
      for (const raw of linkTargets(line)) {
        if (isBrokenLink(file, raw)) {
          broken.push(`${file}:${String(lineNumber)} -> ${raw.trim()}`);
        }
      }
    });
  }
  expect(broken).toStrictEqual([]);
});
