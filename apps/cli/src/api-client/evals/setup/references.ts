import { createHash } from 'node:crypto';
import { realpath } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { isJsonObject, parseJson, zodIssueDetails } from '@malm/contracts';
import type { JsonValue } from '@malm/contracts';
import { evaluationSetupConfigSchema } from '@malm/eval-contracts';
import type { z } from 'zod';
import { CliError } from '../../../errors.ts';
import { readLocalJson } from '../../files/local.ts';
import { openInputs, printable, realSecretFile, refusedSecrets } from './files.ts';
import { repositoryRoot } from './git.ts';
import { uploadRefusal } from './plugin-folder.ts';
import {
  authoredJsonSchema,
  fileReferenceSchema,
  type lockReferenceSchema,
} from './setup.schema.ts';

export type EvalReferences = z.infer<typeof lockReferenceSchema>[];
type Reference = z.infer<typeof fileReferenceSchema>;
type Used = { at: string[]; reference: EvalReferences[number] };
/** One eval.json field that takes its value from a file; never the value itself. */
export type ReferenceUse = { path: string; pointer?: string | undefined; field: string };

const maximumBytes = 1024 ** 2;

const label = ({ path, pointer }: { path: string; pointer?: string | undefined }) =>
  printable(pointer === undefined ? path : `${path}#${pointer}`);

const referenceFailure = (message: string) =>
  new CliError({
    code: 'EVAL_REFERENCE_INVALID',
    message,
    hint: 'Correct the {"$file": …} reference in eval.json or the file it names, then repeat the same command.',
  });

const fieldName = (at: string[]) => printable(at.join('.') || '(root)');

/** Adds which eval.json field, and which reference, a failure belongs to. */
const locate = (error: unknown, place: string) =>
  error instanceof CliError
    ? new CliError(
        {
          code: error.code,
          message: `${place}: ${error.message}`,
          hint: error.hint,
          details: error.details,
        },
        'external',
      )
    : error;

const outside = (root: string, target: string) => {
  const path = relative(root, target);
  return path === '..' || path.startsWith(`..${sep}`) || isAbsolute(path);
};

/** The referenced file's path under the repository, once it is known to be safe to read. */
const referencedPath = async (directory: string, root: string, file: string) => {
  const shown = printable(file);
  if (isAbsolute(file)) {
    throw referenceFailure(`Referenced file ${shown} must be a path relative to eval.json.`);
  }
  const target = resolve(directory, file);
  if (outside(root, target)) {
    throw referenceFailure(`Referenced file ${shown} is outside the repository.`);
  }
  const path = relative(root, target).split(sep).join('/');
  if (realSecretFile(path)) {
    throw refusedSecrets([path]);
  }
  const real = await realpath(target).catch(() => {
    throw referenceFailure(`Referenced file ${shown} does not exist or cannot be read.`);
  });
  if (outside(root, real)) {
    throw referenceFailure(
      `Referenced file ${shown} is a link that points outside the repository.`,
    );
  }
  const reason = await uploadRefusal(root, path);
  if (reason) {
    throw referenceFailure(`Referenced file ${shown} is left out of uploads: ${reason}.`);
  }
  return path;
};

/** Reads one file under the rules setup holds an uploaded sample-project file to. */
const readReferenced = async (root: string, path: string) => {
  const [opened] = await openInputs(root, [path], { vetted: new Set([path]) });
  if (!opened) {
    throw referenceFailure(`Referenced file ${printable(path)} cannot be read.`);
  }
  try {
    if (opened.descriptor.bytes > maximumBytes) {
      throw referenceFailure(`Referenced file ${printable(path)} exceeds 1 MiB.`);
    }
    const bytes = await opened.file.readFile();
    return {
      text: new TextDecoder('utf-8', { fatal: true }).decode(bytes),
      sha256: createHash('sha256').update(bytes).digest('hex'),
    };
  } catch (error) {
    if (error instanceof TypeError) {
      throw referenceFailure(`Referenced file ${printable(path)} is not UTF-8 text.`);
    }
    throw error;
  } finally {
    await opened.file.close();
  }
};

const step = (value: JsonValue | undefined, token: string) => {
  const key = token.replaceAll('~1', '/').replaceAll('~0', '~');
  if (Array.isArray(value)) {
    return /^(?:0|[1-9]\d*)$/u.test(key) ? value[Number(key)] : undefined;
  }
  return isJsonObject(value) && Object.hasOwn(value, key) ? value[key] : undefined;
};

const pick = (text: string, pointer: string) => {
  let value: JsonValue | undefined;
  try {
    value = parseJson(text);
  } catch {
    throw referenceFailure('The file is not valid JSON.');
  }
  for (const token of pointer.split('/').slice(1)) {
    value = step(value, token);
  }
  if (value === undefined) {
    throw referenceFailure('The file has no value at this pointer.');
  }
  if (typeof value !== 'string' && typeof value !== 'number') {
    throw referenceFailure('The value at this pointer is not a string or a number.');
  }
  return String(value);
};

/** Replaces every `{"$file": …}` in the authored JSON with the value it names. */
const resolveReferences = async (directory: string, file: string, authored: JsonValue) => {
  const used: Used[] = [];
  const root = (await repositoryRoot(directory)) ?? directory;
  const readOne = async (reference: Reference, at: string[]) => {
    const path = await referencedPath(directory, root, reference.$file);
    const { text, sha256 } = await readReferenced(root, path);
    const recorded = {
      path: relative(directory, join(root, path)).split(sep).join('/'),
      ...(reference.pointer === undefined ? {} : { pointer: reference.pointer }),
      sha256,
    };
    used.push({ at, reference: recorded });
    return reference.pointer === undefined
      ? text.replace(/\r?\n$/u, '')
      : pick(text, reference.pointer);
  };
  const resolveOne = async (reference: Reference, at: string[]) => {
    const named = label({ path: reference.$file, pointer: reference.pointer });
    return readOne(reference, at).catch((error: unknown) => {
      throw locate(error, `${file}: ${fieldName(at)} (${named})`);
    });
  };
  const walk = async (value: JsonValue, at: string[]): Promise<JsonValue> => {
    if (Array.isArray(value)) {
      const items: JsonValue[] = [];
      for (const [index, item] of value.entries()) {
        items.push(await walk(item, [...at, String(index)]));
      }
      return items;
    }
    if (!isJsonObject(value)) {
      return value;
    }
    if (Object.hasOwn(value, '$file')) {
      const reference = fileReferenceSchema.safeParse(value);
      if (!reference.success) {
        throw referenceFailure(
          `${file}: ${fieldName(at)}: a file reference is {"$file": "relative/path"} with an optional "pointer" such as "/version".`,
        );
      }
      return resolveOne(reference.data, at);
    }
    const entries: [string, JsonValue][] = [];
    for (const [key, entry] of Object.entries(value)) {
      entries.push([key, await walk(entry, [...at, key])]);
    }
    return Object.fromEntries(entries);
  };
  const value = await walk(authored, []);
  const references = [
    ...new Map(used.map(({ reference }) => [label(reference), reference])).values(),
  ];
  const uses: ReferenceUse[] = used.map(({ at, reference: { path, pointer } }) => ({
    path,
    pointer,
    field: at.join('.'),
  }));
  return { value, used, references, uses };
};

/**
 * Resolves the references in an authored eval.json and checks the result against the field rules.
 * A field that fails names the file and pointer its value came from.
 */
export const parseEvalConfig = async (path: string, authored: JsonValue) => {
  const directory = await realpath(dirname(resolve(path)));
  const file = printable(relative(process.cwd(), resolve(path)));
  const { value, used, references, uses } = await resolveReferences(directory, file, authored);
  const parsed = evaluationSetupConfigSchema.safeParse(value);
  if (parsed.success) {
    return { success: true as const, config: parsed.data, references, uses };
  }
  const details = zodIssueDetails(parsed.error.issues);
  const sources: string[] = [];
  const fields = details.fields.map((field) => {
    const source = used.find((item) => item.at.join('.') === field.path.join('.'));
    if (!source) {
      return field;
    }
    const from = label(source.reference);
    sources.push(`${file}: ${field.path.join('.')} comes from ${from}: ${field.message}`);
    return { ...field, message: `${field.message} (from ${from})` };
  });
  return { success: false as const, details: { ...details, fields }, sources };
};

/** The one way the CLI reads eval.json: plain values, plus the files they came from. */
export const readEvalConfig = async (path: string) => {
  const authored = await readLocalJson(path, authoredJsonSchema, maximumBytes);
  const result = await parseEvalConfig(path, authored);
  if (!result.success) {
    throw new CliError({
      code: 'LOCAL_SCHEMA_INVALID',
      message: [
        'The local JSON file does not match the required configuration or receipt schema.',
        ...result.sources,
      ].join('\n'),
      hint: 'Correct the indicated fields, then repeat the same command. No replacement execution is needed.',
      details: { path, ...result.details },
    });
  }
  return { config: result.config, references: result.references, uses: result.uses };
};
