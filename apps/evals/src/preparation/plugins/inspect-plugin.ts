import { EvaluationError } from '../../execution/errors.ts';
import { preparationErrors } from '../errors.ts';
import type { Dirent } from 'node:fs';
import { readFile, readdir } from 'node:fs/promises';
import { basename, extname, isAbsolute, join, relative, resolve } from 'node:path';
import { parseJson } from '@malm/contracts';
import { type EvalInterface, type PluginFormat } from '@malm/eval-contracts';
import {
  pluginManifestSchema,
  pluginPackageSchema,
  pluginMcpConfigSchema,
  missingPluginFileSchema,
} from './inspect-plugin.schema.ts';

type PluginTarget = Extract<EvalInterface, { kind: 'plugin' }>;

const readJson = async (root: string, path: string) => {
  const absolute = resolve(root, path);
  const local = relative(root, absolute);
  if (local.startsWith('..') || isAbsolute(local)) {
    throw new EvaluationError(preparationErrors.pluginPathEscape(path));
  }
  try {
    return parseJson(await readFile(absolute, 'utf8'));
  } catch (error) {
    if (missingPluginFileSchema.safeParse(error).success) {
      return undefined;
    }
    throw error;
  }
};

const escapesRoot = (root: string, path: string) => {
  const local = relative(root, resolve(root, path));
  return local.startsWith('..') || isAbsolute(local);
};

const isMissing = (error: unknown) => missingPluginFileSchema.safeParse(error).success;

const orIfMissing =
  <T>(fallback: T) =>
  (error: unknown): T => {
    if (isMissing(error)) {
      return fallback;
    }
    throw error;
  };

const readManifestSources = async (root: string, target: PluginTarget) => {
  const read = (format: PluginFormat, path: string) =>
    !target.format || target.format === format ? readJson(root, path) : undefined;
  const portable = await read('agent-plugins', 'plugin.json');
  const claude = await read('claude', '.claude-plugin/plugin.json');
  const codex = await read('codex', '.codex-plugin/plugin.json');
  const pkg = await readJson(root, 'package.json');
  return { portable, claude, codex, pkg };
};

type ManifestSources = Awaited<ReturnType<typeof readManifestSources>>;

const availableFormats = (sources: ManifestSources, hasEntry: boolean) => {
  const available: PluginFormat[] = [];
  if (sources.portable !== undefined) {
    available.push('agent-plugins');
  }
  if (sources.claude !== undefined) {
    available.push('claude');
  }
  if (sources.codex !== undefined) {
    available.push('codex');
  }
  if (!available.length && (sources.pkg !== undefined || hasEntry)) {
    available.push('opencode');
  }
  return available;
};

const onlyAvailableFormat = (available: PluginFormat[]) => {
  if (available.includes('agent-plugins')) {
    return 'agent-plugins';
  }
  return available.length === 1 ? available[0] : undefined;
};

const resolveFormat = (target: PluginTarget, available: PluginFormat[]) => {
  const format = target.format ?? onlyAvailableFormat(available);
  if (!format) {
    throw new EvaluationError(preparationErrors.pluginFormatUnknown());
  }
  if (target.entry && format !== 'opencode') {
    throw new EvaluationError(preparationErrors.pluginEntryNotOpenCode());
  }
  return format;
};

const parseManifest = (
  format: PluginFormat,
  sources: ManifestSources,
  entry: string | undefined,
) => {
  if (format === 'opencode') {
    return pluginPackageSchema.parse(
      sources.pkg ?? { name: basename(entry ?? '', extname(entry ?? '')) },
    );
  }
  const unclaimed = format === 'codex' ? sources.codex : sources.portable;
  return pluginManifestSchema.parse(format === 'claude' ? sources.claude : unclaimed);
};

type Manifest = ReturnType<typeof parseManifest>;

const assertPortableSchema = (format: PluginFormat, manifest: Manifest) => {
  if (
    format === 'agent-plugins' &&
    ('$schema' in manifest ? manifest.$schema : undefined) !==
      'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json'
  ) {
    throw new EvaluationError(preparationErrors.pluginSchemaMissing());
  }
};

const declaredSkills = (manifest: Manifest) => {
  if (!('skills' in manifest) || !manifest.skills) {
    return [];
  }
  return Array.isArray(manifest.skills) ? manifest.skills : [manifest.skills];
};

const hasSkillFile = async (file: string) => {
  try {
    await readFile(file);
    return true;
  } catch (error) {
    if (!isMissing(error)) {
      throw error;
    }
    return false;
  }
};

const skillsUnder = async (root: string, path: string) => {
  if (escapesRoot(root, path)) {
    throw new EvaluationError(preparationErrors.pluginSkillPathEscape());
  }
  const directSkill = await readFile(join(root, path, 'SKILL.md')).catch(orIfMissing(undefined));
  if (directSkill) {
    return [basename(path)];
  }
  const entries = await readdir(join(root, path), { withFileTypes: true }).catch(
    orIfMissing<Dirent[]>([]),
  );
  const skills: string[] = [];
  for (const entry of entries.filter((item) => item.isDirectory())) {
    if (await hasSkillFile(join(root, path, entry.name, 'SKILL.md'))) {
      skills.push(entry.name);
    }
  }
  return skills;
};

const findSkills = async (root: string, manifest: Manifest) => {
  const skillPaths = [...new Set(['skills', ...declaredSkills(manifest)])];
  const skills: string[] = [];
  for (const path of skillPaths) {
    skills.push(...(await skillsUnder(root, path)));
  }
  return [...new Set(skills)].sort();
};

const declaredMcpServers = (manifest: Manifest) =>
  'mcpServers' in manifest ? manifest.mcpServers : undefined;

type DeclaredMcpServers = ReturnType<typeof declaredMcpServers>;

const inlineServerNames = (declared: DeclaredMcpServers) =>
  declared && typeof declared === 'object' && !Array.isArray(declared) ? Object.keys(declared) : [];

const mcpConfigPaths = (format: PluginFormat, declared: DeclaredMcpServers) => {
  if (typeof declared === 'string') {
    return [declared];
  }
  if (Array.isArray(declared)) {
    return declared;
  }
  return [format === 'agent-plugins' ? 'mcp.json' : '.mcp.json'];
};

const findMcpServers = async (root: string, format: PluginFormat, manifest: Manifest) => {
  const declared = declaredMcpServers(manifest);
  const serverNames = new Set<string>(inlineServerNames(declared));
  for (const path of mcpConfigPaths(format, declared)) {
    const config = await readJson(root, path);
    if (config !== undefined) {
      Object.keys(pluginMcpConfigSchema.parse(config).mcpServers).forEach((name) =>
        serverNames.add(name),
      );
    }
  }
  return [...serverNames].sort();
};

const isExtensionName = (name: string) =>
  ['hooks', 'agents', 'commands'].includes(name) ||
  /^(?:[a-z][a-z0-9-]*\.){2,}[a-z][a-z0-9-]*$/u.test(name);

const findExtensions = async (root: string, manifest: Manifest) => {
  const entries = await readdir(root);
  return [
    ...new Set([
      ...('extensions' in manifest ? Object.keys(manifest.extensions ?? {}) : []),
      ...['hooks', 'agents', 'commands'].filter((name) => name in manifest),
      ...entries.filter(isExtensionName),
    ]),
  ].sort();
};

const assertEntry = async (root: string, entry: string | undefined) => {
  if (!entry) {
    return;
  }
  if (escapesRoot(root, entry)) {
    throw new EvaluationError(preparationErrors.openCodeEntryEscape());
  }
  await readFile(resolve(root, entry));
};

export const inspectPlugin = async (root: string, target: PluginTarget) => {
  const sources = await readManifestSources(root, target);
  const format = resolveFormat(target, availableFormats(sources, Boolean(target.entry)));
  const manifest = parseManifest(format, sources, target.entry);
  assertPortableSchema(format, manifest);
  const skills = await findSkills(root, manifest);
  const mcpServers = await findMcpServers(root, format, manifest);
  const extensions = await findExtensions(root, manifest);
  await assertEntry(root, target.entry);
  return {
    identity: { name: manifest.name, ...(manifest.version ? { version: manifest.version } : {}) },
    format,
    ...(target.entry ? { entry: target.entry } : {}),
    inspection: {
      kind: 'plugin' as const,
      skills,
      mcp_servers: mcpServers,
      extensions,
    },
  };
};
