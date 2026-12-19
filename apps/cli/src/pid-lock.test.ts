import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { acquirePidLock } from './pid-lock.ts';
import { pidLockSchema } from './pid-lock.schema.ts';

let dir: string;
let path: string;
const busy = () => new Error('busy');
const readRecord = async () => pidLockSchema.parse(JSON.parse(await readFile(path, 'utf8')));
const record = (pid: number, token: string, createdAt = new Date().toISOString()) =>
  writeFile(path, JSON.stringify({ pid, created_at: createdAt, token }));

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'pid-lock-'));
  path = join(dir, 'x.lock');
});
afterEach(() => rm(dir, { recursive: true, force: true }));

describe('acquirePidLock', () => {
  it('reclaims a lock whose process is gone', async () => {
    await record(2 ** 22 + 1, 'dead');
    const lock = await acquirePidLock(path, { waitMilliseconds: 0, busy });
    expect((await readRecord()).pid).toBe(process.pid);
    await lock.release();
  });

  it('reclaims a corrupt record whose pid is too large to signal', async () => {
    await record(2 ** 40, 'huge');
    const lock = await acquirePidLock(path, { waitMilliseconds: 0, busy });
    expect((await readRecord()).pid).toBe(process.pid);
    await lock.release();
  });

  it('refuses a live pid with an unreadable created_at when there is no age limit', async () => {
    await record(process.pid, 'live', 'not a date');
    await expect(acquirePidLock(path, { waitMilliseconds: 0, busy })).rejects.toThrow('busy');
  });

  it('refuses a live lock', async () => {
    await record(process.pid, 'live');
    await expect(acquirePidLock(path, { waitMilliseconds: 0, busy })).rejects.toThrow('busy');
  });

  it('refuses an unreadable record instead of stealing it', async () => {
    await writeFile(path, '{"pid":');
    await expect(acquirePidLock(path, { waitMilliseconds: 0, busy })).rejects.toThrow('busy');
  });

  it('reclaims a live lock older than the age limit', async () => {
    await record(process.pid, 'old', new Date(0).toISOString());
    const lock = await acquirePidLock(path, {
      waitMilliseconds: 0,
      maxAgeMilliseconds: 1000,
      busy,
    });
    expect((await readRecord()).token).not.toBe('old');
    await lock.release();
  });

  it('release leaves another holder lock alone', async () => {
    const lock = await acquirePidLock(path, { waitMilliseconds: 0, busy });
    await record(process.pid, 'someone-else');
    await lock.release();
    expect((await readRecord()).token).toBe('someone-else');
  });
});
