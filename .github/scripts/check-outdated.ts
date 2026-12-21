// Fails when more direct dependencies are behind their newest eligible version than MAX_BEHIND allows.
// Usage: node --experimental-strip-types .github/scripts/check-outdated.ts
import { spawnSync } from 'node:child_process';
import { parseJson } from '@malm/contracts';
import { outdatedSchema, registryTimesSchema } from './check-outdated.schema.ts';
import {
  isOverCap,
  MAX_BEHIND,
  MIN_RELEASE_AGE_DAYS,
  newestEligible,
  type Behind,
} from './check-outdated.rule.ts';

// `pnpm outdated` exits 1 when anything is outdated, so read stdout instead of the exit status.
const outdated = outdatedSchema.parse(
  parseJson(
    spawnSync('pnpm', ['outdated', '-r', '--format', 'json'], {
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    }).stdout || '{}',
  ),
);

const behind: Behind[] = [];
const skipped: string[] = [];
for (const [name, { current }] of Object.entries(outdated)) {
  const response = await fetch(`https://registry.npmjs.org/${name.replace('/', '%2f')}`);
  if (!current || !response.ok) {
    skipped.push(name);
    continue;
  }
  const { time } = registryTimesSchema.parse(await response.json());
  const newest = newestEligible(current, time, new Date());
  if (newest) {
    behind.push({ name, current, newest });
  }
}

for (const { name, current, newest } of behind) {
  console.log(`${name} ${current} -> ${newest}`);
}
if (skipped.length > 0) {
  console.log(`Not compared (no registry entry): ${skipped.join(', ')}`);
}
console.log(
  `${String(behind.length)} packages behind (cap ${String(MAX_BEHIND)}; releases under ${String(MIN_RELEASE_AGE_DAYS)} days old ignored)`,
);
if (isOverCap(behind.length)) {
  console.error(
    `More than ${String(MAX_BEHIND)} packages are behind. Bump packages until the count is at or below the cap.`,
  );
  process.exitCode = 1;
}
