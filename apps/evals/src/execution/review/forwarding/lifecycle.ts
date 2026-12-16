import { constants } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import type { ReviewExecutionInput } from '../review-runtime.schema.ts';
import { canonicalJson, toJsonValue, parseJson } from '@malm/contracts';
import type { z } from 'zod';
import { atomicFile, durableDirectory } from '../../../storage/io/atomic-file.ts';
import { engineJson } from '../../../preparation/docker/containers/engine.ts';
import { OwnedContainerError } from '../../../preparation/docker/containers/containers.schema.ts';
import {
  reviewerNameSchema,
  reviewerLaunchIntentSchema,
  reviewerCreatedSchema,
  reviewerStartSchema,
  reviewerStartedSchema,
  reviewerSettledSchema,
  reviewerExistsSchema,
} from './lifecycle.schema.ts';
import { errorCode } from '@malm/os-compat';

const held = () =>
  new Error('Reviewer Docker operation has no durable settlement; preserve ownership and scratch.');
export const forwardedReviewerLifecycle = (
  input: ReviewExecutionInput,
  name: string,
  enabled: boolean,
) =>
  reviewerLifecycle(
    input.scratchRoot ?? tmpdir(),
    enabled
      ? {
          schema_version: 1,
          execution_id: input.executionId ?? '',
          name,
          image_id: input.runtime.image_id,
        }
      : null,
  );
const hash = (value: Parameters<typeof toJsonValue>[0]) => canonicalJson(toJsonValue(value)).hash;
const privateDirectory = async (path: string) => {
  const info = await lstat(path);
  if (
    !info.isDirectory() ||
    info.uid !== process.getuid?.() ||
    info.mode & 0o077 ||
    (await realpath(path)) !== path
  ) {
    throw held();
  }
};
const read = async <T extends z.ZodType>(directory: string, name: string, schema: T) => {
  await privateDirectory(directory);
  let file;
  try {
    file = await open(
      join(directory, name),
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
  } catch (error) {
    if (errorCode(error) === 'ENOENT') {
      return null;
    }
    throw error;
  }
  try {
    const info = await file.stat();
    if (
      !info.isFile() ||
      info.uid !== process.getuid?.() ||
      info.mode & 0o077 ||
      info.size > 65536
    ) {
      throw held();
    }
    return schema.parse(parseJson(await file.readFile('utf8')));
  } finally {
    await file.close();
  }
};
const write = async <T extends z.ZodType<object>>(
  directory: string,
  name: string,
  options: { schema: T; value: z.input<T> },
) => {
  const { schema, value } = options;
  const parsed = schema.parse(value);
  await atomicFile(join(directory, name), canonicalJson(toJsonValue(parsed)).bytes);
  return parsed;
};
type Intent = z.infer<typeof reviewerLaunchIntentSchema>;
type Created = z.infer<typeof reviewerCreatedSchema>;
type Start = z.infer<typeof reviewerStartSchema>;
type Started = z.infer<typeof reviewerStartedSchema>;
type Settled = z.infer<typeof reviewerSettledSchema>;
const createdMatches = (intent: Intent, created: Created | null) =>
  !created || created.intent_sha256 === hash(intent);
const startMatches = (created: Created | null, start: Start | null) =>
  !start ||
  (created !== null &&
    start.created_sha256 === hash(created) &&
    start.container_id === created.container_id);
const startedMatches = (start: Start | null, started: Started | null) =>
  !started ||
  (start !== null &&
    started.start_sha256 === hash(start) &&
    started.container_id === start.container_id);
const settledMatches = (
  records: {
    intent: Intent;
    created: Created | null;
    start: Start | null;
    started: Started | null;
  },
  settled: Settled | null,
) => {
  const { intent, created, start, started } = records;
  return (
    !settled ||
    (created !== null &&
      settled.intent_sha256 === hash(intent) &&
      settled.container_id === created.container_id &&
      !(start && !started))
  );
};
const recordsConsistent = (value: {
  intent: Intent;
  created: Created | null;
  start: Start | null;
  started: Started | null;
  settled: Settled | null;
}) =>
  createdMatches(value.intent, value.created) &&
  startMatches(value.created, value.start) &&
  startedMatches(value.start, value.started) &&
  settledMatches(value, value.settled);
const records = async (directory: string) => {
  const intent = await read(directory, 'intent.json', reviewerLaunchIntentSchema);
  if (!intent) {
    throw held();
  }
  const created = await read(directory, 'created.json', reviewerCreatedSchema);
  const start = await read(directory, 'start.json', reviewerStartSchema);
  const started = await read(directory, 'started.json', reviewerStartedSchema);
  const settled = await read(directory, 'settled.json', reviewerSettledSchema);
  if (!recordsConsistent({ intent, created, start, started, settled })) {
    throw held();
  }
  return { directory, intent, created, start, started, settled };
};
export const assertReviewerAbsent = async (id: string) => {
  try {
    await engineJson({
      method: 'GET',
      path: `/v1.56/containers/${id}/json`,
      body: null,
      result: reviewerExistsSchema,
    });
  } catch (error) {
    if (error instanceof OwnedContainerError && error.status === 404) {
      return;
    }
    throw error;
  }
  throw held();
};
export const settleReviewerLaunch = async (directory: string, absent = assertReviewerAbsent) => {
  const value = await records(directory);
  if (!value.created || (value.start && !value.started)) {
    throw held();
  }
  await absent(value.created.container_id);
  if (!value.settled) {
    await write(directory, 'settled.json', {
      schema: reviewerSettledSchema,
      value: {
        intent_sha256: hash(value.intent),
        container_id: value.created.container_id,
      },
    });
  }
};

/** Forwarded review requests stay fenced across lost Docker create/start responses. */
export const reviewerLifecycle = (
  scratch: string,
  intent: z.input<typeof reviewerLaunchIntentSchema> | null,
) => {
  const directory = intent
    ? join(scratch, 'reviewer-launches', reviewerNameSchema.parse(intent.name))
    : null;
  let issued = false;
  return {
    create: async <T extends { stdout: string }>(work: () => Promise<T>) => {
      if (!directory || !intent) {
        return work();
      }
      await durableDirectory(directory);
      await privateDirectory(directory);
      const saved = await write(directory, 'intent.json', {
        schema: reviewerLaunchIntentSchema,
        value: intent,
      });
      issued = true;
      const result = await work();
      await write(directory, 'created.json', {
        schema: reviewerCreatedSchema,
        value: { intent_sha256: hash(saved), container_id: result.stdout.trim() },
      });
      return result;
    },
    start: async <T>(work: () => Promise<T>) => {
      if (!directory) {
        return work();
      }
      const value = await records(directory);
      if (!value.created) {
        throw held();
      }
      const start = await write(directory, 'start.json', {
        schema: reviewerStartSchema,
        value: { created_sha256: hash(value.created), container_id: value.created.container_id },
      });
      const result = await work();
      await write(directory, 'started.json', {
        schema: reviewerStartedSchema,
        value: { start_sha256: hash(start), container_id: value.created.container_id },
      });
      return result;
    },
    settle: async (removed: boolean) => {
      if (!issued || !directory) {
        return true;
      }
      if (!removed) {
        return false;
      }
      try {
        await settleReviewerLaunch(directory);
        return true;
      } catch (error) {
        process.stderr.write(
          `SETTLEDEBUG ${String(error instanceof Error ? error.stack : error).slice(0, 700)}\n`,
        );
        return false;
      }
    },
  };
};
